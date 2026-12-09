import { assertPublicUrl } from '@harbor/connectors'
import {
  and,
  type Db,
  decryptSecret,
  eq,
  inArray,
  inShop,
  lt,
  members,
  notifyUsers,
  organizations,
  posts,
  requireShopId,
  sql,
  webhookDeliveries,
  webhooks,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { log } from '@harbor/log'
import { isWebhookEvent, QUEUES, type ShopEventData, type WebhookEvent, type WebhookSendJob } from '@harbor/shared'
import type { PgBoss } from 'pg-boss'
import { Webhook } from 'standardwebhooks'

/**
 * Seconds to wait before each retry: the Standard Webhooks schedule (5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 14 h,
 * 20 h, 24 h), about three days in all. After the last one fails, the webhook is switched off and the owner told.
 */
export const RETRY_AFTER_S = [5, 300, 1800, 7200, 18_000, 36_000, 50_400, 72_000, 86_400]
const TIMEOUT_MS = 15_000
/** How long deliveries stay in the log. */
const KEEP_DAYS = 30

type ShopEvent = { id: string; type: string; subjectId: string; summary: string; data: ShopEventData | null }

const link = (path: string) => `${publicUrl}${path}`

/** What a delivery says about an event: the order, the product option or the chat, with no keys or notes. */
async function dataOf(db: Db, event: ShopEvent): Promise<Record<string, unknown> | null> {
  if (event.type.startsWith('order.')) {
    const { rows } = await db.execute<{
      number: number
      status: string
      payment_status: string
      currency: string
      subtotal: string
      delivery_fee: string
      total: string
      name: string | null
      phone: string | null
      email: string | null
      address: string | null
      city: string | null
      pays_on_delivery: boolean | null
      courier: string | null
      tracking_number: string | null
      created_at: string
    }>(sql`
      select o.number, o.status, o.payment_status, o.currency, o.subtotal, o.delivery_fee, o.total,
        coalesce(o.customer_name, ct.name) as name, coalesce(o.phone, ct.phone) as phone, ct.email,
        o.address, o.city, o.pays_on_delivery, o.courier, o.tracking_number, o.created_at
      from orders o join contacts ct on ct.id = o.contact_id where o.id = ${event.subjectId}`)
    const o = rows[0]
    if (!o) return null
    const { rows: items } = await db.execute<{ name: string; option: string; quantity: number; price: string }>(sql`
      select product_name as name, variant_label as option, quantity, unit_price as price
      from order_items where order_id = ${event.subjectId} order by product_name`)
    return {
      order: {
        id: event.subjectId,
        number: o.number,
        status: o.status,
        paymentStatus: o.payment_status,
        paysOnDelivery: o.pays_on_delivery,
        currency: o.currency,
        subtotal: Number(o.subtotal),
        deliveryFee: Number(o.delivery_fee),
        total: Number(o.total),
        items: items.map((i) => ({
          name: i.name,
          option: i.option === 'Default' ? null : i.option,
          quantity: i.quantity,
          price: Number(i.price),
        })),
        customer: { name: o.name, phone: o.phone, email: o.email },
        delivery: { address: o.address, city: o.city, courier: o.courier, trackingNumber: o.tracking_number },
        createdAt: new Date(o.created_at).toISOString(),
        link: link(`/orders?order=${o.number}`),
      },
    }
  }
  if (event.type.startsWith('stock.')) {
    const { rows } = await db.execute<{
      product_id: string
      name: string
      label: string
      sku: string | null
      price: string
      stock: number
    }>(sql`
      select p.id as product_id, p.name, v.label, v.sku, v.price, v.stock
      from product_variants v join products p on p.id = v.product_id where v.id = ${event.subjectId}`)
    const v = rows[0]
    if (!v) return null
    return {
      product: {
        id: v.product_id,
        name: v.name,
        option: v.label === 'Default' ? null : v.label,
        optionId: event.subjectId,
        sku: v.sku,
        price: Number(v.price),
        stock: v.stock,
      },
    }
  }
  if (event.type.startsWith('chat.')) {
    const { rows } = await db.execute<{
      name: string | null
      phone: string | null
      channel: string
      last: string | null
    }>(sql`
      select ct.name, ct.phone, i.channel,
        (select m.content from messages m where m.conversation_id = c.id and m.direction = 'inbound'
          and not m.is_private order by m.created_at desc limit 1) as last
      from conversations c join contacts ct on ct.id = c.contact_id join inboxes i on i.id = c.inbox_id
      where c.id = ${event.subjectId}`)
    const c = rows[0]
    if (!c) return null
    return {
      chat: {
        id: event.subjectId,
        channel: c.channel,
        customer: { name: c.name, phone: c.phone },
        lastMessage: c.last?.slice(0, 1000) ?? null,
        ...(event.data?.handover ? { handoverReason: event.data.handover } : {}),
        link: link(`/inbox/${event.subjectId}`),
      },
    }
  }
  if (event.type.startsWith('post.')) {
    const [p] = await db.select().from(posts).where(eq(posts.id, event.subjectId))
    if (!p) return null
    return {
      post: {
        id: p.id,
        status: p.status,
        caption: p.caption,
        captions: p.captions,
        photos: p.images.length,
        scheduledAt: p.scheduledAt?.toISOString() ?? null,
        writtenBy: p.source === 'ai' ? 'ai' : 'person',
        accounts: p.results.map((r) => ({
          channel: r.channel,
          url: r.url ?? null,
          postedAt: r.postedAt ?? null,
          error: r.error ?? null,
        })),
        link: link(`/posts?post=${p.id}`),
      },
    }
  }
  return null
}

/** The envelope every delivery has (Standard Webhooks): what happened, when, and the details. */
const envelope = (type: WebhookEvent, summary: string, data: Record<string, unknown>) => ({
  type,
  timestamp: new Date().toISOString(),
  version: 1,
  data: { summary, ...data },
})

/** Queues one delivery now (or after `delaySeconds`). */
export const queueDelivery = (boss: PgBoss, job: WebhookSendJob, delaySeconds = 0) =>
  boss.send(QUEUES.webhookSend, job, { retryLimit: 0, ...(delaySeconds ? { startAfter: delaySeconds } : {}) })

/** A new shop event: one delivery for each switched-on webhook that wants it. Run inside the shop. */
export async function fanOutToWebhooks(db: Db, boss: PgBoss, event: ShopEvent) {
  if (!isWebhookEvent(event.type)) return
  const targets = await db
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.enabled, true), sql`${event.type} = any(${webhooks.events})`))
  if (targets.length === 0) return
  const data = await dataOf(db, event)
  if (!data) return
  const payload = envelope(event.type, event.summary, data)
  for (const target of targets) {
    const [delivery] = await db
      .insert(webhookDeliveries)
      .values({ webhookId: target.id, messageId: `msg_${event.id}`, type: event.type, payload })
      .returning({ id: webhookDeliveries.id })
    if (delivery) await queueDelivery(boss, { shopId: requireShopId(), deliveryId: delivery.id })
  }
}

/** Owners and admins of the current shop. */
async function owners(db: Db) {
  const rows = await db
    .select({ id: members.userId })
    .from(members)
    .where(and(eq(members.organizationId, requireShopId()), inArray(members.role, ['owner', 'admin'])))
  return rows.map((r) => r.id)
}

async function switchOff(db: Db, webhookId: string, url: string, reason: string) {
  await db.update(webhooks).set({ enabled: false, offReason: reason }).where(eq(webhooks.id, webhookId))
  await notifyUsers(db, await owners(db), {
    kind: 'setup',
    actorType: 'system',
    body: `Webhook to ${new URL(url).host} stopped: ${reason} Fix the address and turn it back on in Settings → Connectors.`,
  })
}

/**
 * Sends one delivery, signed with the webhook's secret. 2xx is delivered; 410 ("gone") switches the webhook off at
 * once; anything else (redirects included) is retried on the schedule, and the last failure switches it off.
 * `allowPrivate` is for the eval's local receiver only. Run inside the shop.
 */
export async function sendDelivery(db: Db, boss: PgBoss, deliveryId: string, { allowPrivate = false } = {}) {
  const [row] = await db
    .select({ d: webhookDeliveries, w: webhooks })
    .from(webhookDeliveries)
    .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
    .where(eq(webhookDeliveries.id, deliveryId))
  if (row?.d.status !== 'pending') return
  const { d, w } = row
  const finish = (values: Partial<typeof webhookDeliveries.$inferInsert>) =>
    db
      .update(webhookDeliveries)
      .set({ attempts: d.attempts + 1, ...values })
      .where(eq(webhookDeliveries.id, d.id))
  // A test or a resend goes out even when the webhook is off; new events only reach switched-on ones.
  const url = decryptSecret(w.urlEncrypted)
  let code: number | null = null
  let error: string | null = null
  try {
    if (!allowPrivate) await assertPublicUrl(url, { httpsOnly: true })
    const body = JSON.stringify(d.payload)
    const now = new Date()
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'Harbor-Webhooks/1',
      'webhook-id': d.messageId,
      'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
      'webhook-signature': new Webhook(decryptSecret(w.secretEncrypted)).sign(d.messageId, now, body),
    }
    if (w.headerName && w.headerValueEncrypted) headers[w.headerName] = decryptSecret(w.headerValueEncrypted)
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    code = res.status
    if (res.status >= 200 && res.status < 300) {
      await finish({
        status: 'delivered',
        responseCode: code,
        error: null,
        nextAttemptAt: null,
        deliveredAt: new Date(),
      })
      return
    }
    error =
      res.status >= 300 && res.status < 400
        ? 'The address redirected; use the final address.'
        : `Answered ${res.status}`
  } catch (err) {
    error =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'No answer within 15 seconds'
        : err instanceof Error
          ? err.message.slice(0, 300)
          : 'Could not connect'
  }
  if (code === 410) {
    await finish({ status: 'failed', responseCode: code, error: 'The address says it’s gone', nextAttemptAt: null })
    await switchOff(db, w.id, url, 'the address says it no longer exists.')
    return
  }
  const wait = RETRY_AFTER_S[d.attempts]
  if (wait === undefined) {
    await finish({ status: 'failed', responseCode: code, error, nextAttemptAt: null })
    if (w.enabled) await switchOff(db, w.id, url, 'it kept failing for about three days.')
    return
  }
  await finish({ responseCode: code, error, nextAttemptAt: new Date(Date.now() + wait * 1000) })
  await queueDelivery(boss, { shopId: requireShopId(), deliveryId: d.id }, wait)
}

/** Drops deliveries older than 30 days, in every shop. Part of the daily upkeep. */
export async function cleanOldDeliveries(db: Db) {
  for (const shop of await db.select({ id: organizations.id }).from(organizations)) {
    await inShop(shop.id, () =>
      db
        .delete(webhookDeliveries)
        .where(lt(webhookDeliveries.createdAt, new Date(Date.now() - KEEP_DAYS * 86_400_000))),
    ).catch((err) => log.error('[webhooks] clean failed', { shopId: shop.id, error: err }))
  }
}
