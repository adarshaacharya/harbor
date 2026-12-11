import { randomBytes } from 'node:crypto'
import { maskUrl } from '@harbor/ai'
import { assertPublicUrl } from '@harbor/connectors'
import {
  type Db,
  decryptSecret,
  desc,
  encryptSecret,
  eq,
  getWorkspace,
  requireShopId,
  sql,
  webhookDeliveries,
  webhooks,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import {
  QUEUES,
  type WebhookDeliveryItem,
  type WebhookEvent,
  type WebhookItem,
  type WebhookSendJob,
  webhookBody,
  webhookSettingsBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Row = typeof webhooks.$inferSelect
type Stats = { webhook_id: string; sent7d: number; failed7d: number; last_at: string | null }

const toItem = (row: Row, s?: Stats): WebhookItem => ({
  id: row.id,
  url: row.url,
  events: row.events as WebhookEvent[],
  headerName: row.headerName,
  hasHeaderValue: Boolean(row.headerValueEncrypted),
  enabled: row.enabled,
  offReason: row.offReason,
  createdAt: row.createdAt.toISOString(),
  stats: {
    sent7d: s?.sent7d ?? 0,
    failed7d: s?.failed7d ?? 0,
    lastAt: s?.last_at ? new Date(s.last_at).toISOString() : null,
  },
})

const toDelivery = (d: typeof webhookDeliveries.$inferSelect): WebhookDeliveryItem => ({
  id: d.id,
  messageId: d.messageId,
  type: d.type,
  status: d.status,
  attempts: d.attempts,
  responseCode: d.responseCode,
  error: d.error,
  nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null,
  createdAt: d.createdAt.toISOString(),
})

/** A Standard Webhooks signing secret: "whsec_" and 24 random bytes in base64. */
const newSecret = () => `whsec_${randomBytes(24).toString('base64')}`

/** What "Send test" sends: a made-up order, marked as a test. */
const sample = (currency: string) => ({
  type: 'order.placed',
  timestamp: new Date().toISOString(),
  version: 1,
  test: true,
  data: {
    summary: 'Test from your shop: a made-up order',
    order: {
      id: '00000000-0000-0000-0000-000000000000',
      number: 1001,
      status: 'pending',
      paymentStatus: 'unpaid',
      paysOnDelivery: true,
      currency,
      subtotal: 40,
      deliveryFee: 5,
      total: 45,
      items: [{ name: 'Blue T-shirt', option: 'M', quantity: 1, price: 40 }],
      customer: { name: 'Alex', phone: '+15555550100', email: null },
      delivery: { address: '12 High Street', city: 'London', courier: null, trackingNumber: null },
      createdAt: new Date().toISOString(),
      link: `${publicUrl}/orders`,
    },
  },
})

/**
 * The shop's webhooks: addresses that get its events (Zapier, n8n, Make, its own system), each with its own events,
 * secret, on/off and a 30-day delivery log. Owners and admins only.
 */
export function outgoingWebhookRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()
  const queue = (deliveryId: string) =>
    boss.send(QUEUES.webhookSend, { shopId: requireShopId(), deliveryId } satisfies WebhookSendJob, { retryLimit: 0 })
  const stats = async () => {
    const { rows } = await db.execute<Stats>(sql`select webhook_id,
      (count(*) filter (where created_at > now() - interval '7 days' and status = 'delivered'))::int as sent7d,
      (count(*) filter (where created_at > now() - interval '7 days' and status = 'failed'))::int as failed7d,
      max(created_at) as last_at from webhook_deliveries group by webhook_id`)
    return new Map(rows.map((s) => [s.webhook_id, s]))
  }
  const find = async (id: string) => (await db.select().from(webhooks).where(eq(webhooks.id, id)))[0]
  const checkUrl = (url: string) =>
    assertPublicUrl(url, { httpsOnly: true }).then(
      () => null,
      (err: Error) => err.message,
    )

  app.get('/', can('update', 'Workspace'), async (c) => {
    const [rows, byId] = await Promise.all([db.select().from(webhooks).orderBy(webhooks.createdAt), stats()])
    return c.json(rows.map((r) => toItem(r, byId.get(r.id))))
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', webhookBody), async (c) => {
    const { url, events, headerName, headerValue } = c.req.valid('json')
    const problem = await checkUrl(url)
    if (problem) return c.json({ error: problem }, 422)
    const [row] = await db
      .insert(webhooks)
      .values({
        url: maskUrl(url),
        urlEncrypted: encryptSecret(url),
        events,
        secretEncrypted: encryptSecret(newSecret()),
        headerName: headerName || null,
        headerValueEncrypted: headerName && headerValue ? encryptSecret(headerValue) : null,
      })
      .returning()
    return row ? c.json(toItem(row), 201) : c.json({ error: 'Could not save' }, 500)
  })

  // Changes the address or the header; the secret stays.
  app.put('/:id', can('update', 'Workspace'), zValidator('json', webhookBody), async (c) => {
    const current = await find(c.req.param('id'))
    if (!current) return c.json({ error: 'Webhook not found' }, 404)
    const body = c.req.valid('json')
    // The form shows the masked address; left as is, the saved real one is kept.
    const url = body.url === current.url ? decryptSecret(current.urlEncrypted) : body.url
    const problem = await checkUrl(url)
    if (problem) return c.json({ error: problem }, 422)
    const headerName = body.headerName || null
    const [row] = await db
      .update(webhooks)
      .set({
        url: maskUrl(url),
        urlEncrypted: encryptSecret(url),
        events: body.events,
        headerName,
        headerValueEncrypted: !headerName
          ? null
          : body.headerValue
            ? encryptSecret(body.headerValue)
            : current.headerValueEncrypted,
      })
      .where(eq(webhooks.id, current.id))
      .returning()
    return row ? c.json(toItem(row, (await stats()).get(row.id))) : c.json({ error: 'Webhook not found' }, 404)
  })

  // On/off and which events. Turning it back on clears why it was switched off.
  app.patch('/:id', can('update', 'Workspace'), zValidator('json', webhookSettingsBody), async (c) => {
    const body = c.req.valid('json')
    const [row] = await db
      .update(webhooks)
      .set({ ...body, ...(body.enabled ? { offReason: null } : {}) })
      .where(eq(webhooks.id, c.req.param('id')))
      .returning()
    return row ? c.json(toItem(row, (await stats()).get(row.id))) : c.json({ error: 'Webhook not found' }, 404)
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(webhooks).where(eq(webhooks.id, c.req.param('id')))
    return c.body(null, 204)
  })

  // The signing secret, for the receiving app to check signatures.
  app.get('/:id/secret', can('update', 'Workspace'), async (c) => {
    const row = await find(c.req.param('id'))
    return row ? c.json({ secret: decryptSecret(row.secretEncrypted) }) : c.json({ error: 'Webhook not found' }, 404)
  })

  app.get('/:id/deliveries', can('update', 'Workspace'), async (c) => {
    const rows = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.webhookId, c.req.param('id')))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(50)
    return c.json(rows.map(toDelivery))
  })

  // A made-up order, sent now (even while it's off), to try the receiving app.
  app.post('/:id/test', can('update', 'Workspace'), async (c) => {
    const row = await find(c.req.param('id'))
    if (!row) return c.json({ error: 'Webhook not found' }, 404)
    const [delivery] = await db
      .insert(webhookDeliveries)
      .values({
        webhookId: row.id,
        messageId: `msg_test_${randomBytes(8).toString('hex')}`,
        type: 'order.placed',
        payload: sample((await getWorkspace(db)).currency),
      })
      .returning()
    if (!delivery) return c.json({ error: 'Could not send' }, 500)
    await queue(delivery.id)
    return c.json(toDelivery(delivery), 201)
  })

  // Sends a delivery again, with the same message id so the receiver can tell it's a repeat.
  app.post('/:id/deliveries/:deliveryId/resend', can('update', 'Workspace'), async (c) => {
    const [old] = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, c.req.param('deliveryId')))
    if (!old || old.webhookId !== c.req.param('id')) return c.json({ error: 'Delivery not found' }, 404)
    const [delivery] = await db
      .insert(webhookDeliveries)
      .values({ webhookId: old.webhookId, messageId: old.messageId, type: old.type, payload: old.payload })
      .returning()
    if (!delivery) return c.json({ error: 'Could not resend' }, 500)
    await queue(delivery.id)
    return c.json(toDelivery(delivery), 201)
  })

  return app
}
