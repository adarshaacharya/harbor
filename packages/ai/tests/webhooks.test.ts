/**
 * Webhooks: a shop event reaches a webhook that wants it, signed the Standard Webhooks way (checked here with plain
 * HMAC, not the library that signed it), with the order's details and no notes; an event it didn't pick isn't sent; a
 * failure is retried with the same message id; "gone" (410) and running out of retries switch it off and tell the
 * owner; a private address is refused outside this test.
 *
 * A local receiver stands in for Zapier; each test's webhook and its log are removed afterwards.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encryptSecret, eq, getDb, notifications, sql, webhookDeliveries, webhooks } from '@harbor/db'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fanOutToWebhooks, RETRY_AFTER_S, sendDelivery } from '../../../apps/worker/src/webhooks.ts'
import { inDevShop } from './shop.ts'

// The receiver: answers with whatever `answer` says, and keeps what it got.
let answer = 200
const got: { headers: IncomingHttpHeaders; body: string }[] = []
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => {
    body += c
  })
  req.on('end', () => {
    got.push({ headers: req.headers, body })
    res.writeHead(answer).end()
  })
})
let url = ''
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`
})
afterAll(() => {
  server.close()
})

/** Standard Webhooks: base64 HMAC-SHA256 of "id.timestamp.body" with the secret's bytes after "whsec_". */
const signatureOk = (secret: string, h: IncomingHttpHeaders, body: string) => {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key)
    .update(`${h['webhook-id']}.${h['webhook-timestamp']}.${body}`)
    .digest('base64')
  return String(h['webhook-signature'])
    .split(' ')
    .some((s) => s === `v1,${expected}`)
}

const OWNER_TOLD = 'Webhook to 127.0.0.1%'

/**
 * Runs `fn` with a webhook for "order.placed" pointing at the receiver, an order of the dev shop with items, and a
 * queue that keeps what it was given; removes the webhook and the owner's notes afterwards.
 */
function withHook(
  fn: (t: {
    hook: typeof webhooks.$inferSelect
    secret: string
    event: (type: string) => Parameters<typeof fanOutToWebhooks>[2]
    order: { id: string; number: number }
    jobs: { data: unknown; options: unknown }[]
    boss: Parameters<typeof fanOutToWebhooks>[1]
    deliveries: () => Promise<(typeof webhookDeliveries.$inferSelect)[]>
    state: () => Promise<typeof webhooks.$inferSelect | undefined>
  }) => Promise<void>,
) {
  return inDevShop(async () => {
    const db = getDb()
    answer = 200
    got.length = 0
    const { rows: orders } = await db.execute<{ id: string; number: number }>(
      sql`select o.id, o.number from orders o where exists (select 1 from order_items i where i.order_id = o.id) limit 1`,
    )
    const order = orders[0]
    if (!order) throw new Error('The dev shop needs an order with items')
    const secret = `whsec_${randomBytes(24).toString('base64')}`
    const [hook] = await db
      .insert(webhooks)
      .values({
        url,
        urlEncrypted: encryptSecret(url),
        events: ['order.placed'],
        secretEncrypted: encryptSecret(secret),
        headerName: 'X-Password',
        headerValueEncrypted: encryptSecret('open-sesame'),
      })
      .returning()
    if (!hook) throw new Error('webhook insert failed')
    const jobs: { data: unknown; options: unknown }[] = []
    const boss = {
      send: async (_q: string, data: unknown, options: unknown) => jobs.push({ data, options }),
    } as never
    try {
      await fn({
        hook,
        secret,
        order,
        jobs,
        boss,
        event: (type) => ({
          id: randomUUID(),
          type: type as never,
          subjectId: order.id,
          summary: `Order #${order.number} ${type}`,
          data: null,
        }),
        deliveries: () => db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hook.id)),
        state: async () => (await db.select().from(webhooks).where(eq(webhooks.id, hook.id)))[0],
      })
    } finally {
      await db.delete(webhooks).where(eq(webhooks.id, hook.id))
      await db.delete(notifications).where(sql`${notifications.body} like ${OWNER_TOLD}`)
    }
  })
}

it('doesn’t send an event the webhook didn’t pick', () =>
  withHook(async ({ boss, event, deliveries }) => {
    await fanOutToWebhooks(getDb(), boss, event('order.paid'))
    expect(await deliveries()).toHaveLength(0)
  }))

it('sends an event it picked once, signed, with the order and no internal notes', () =>
  withHook(async ({ boss, event, deliveries, jobs, secret, order }) => {
    const db = getDb()
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const [first] = await deliveries()
    if (!first) throw new Error('no delivery')
    expect(jobs).toHaveLength(1)

    await sendDelivery(db, boss, first.id, { allowPrivate: true })
    const hit = got[0]
    if (!hit) throw new Error('nothing arrived')
    expect(signatureOk(secret, hit.headers, hit.body)).toBe(true)
    const body = JSON.parse(hit.body)
    expect(body.type).toBe('order.placed')
    expect(body.data?.order?.number).toBe(order.number)
    expect(body.data?.order?.items?.length).toBeGreaterThan(0)
    expect(body.data?.order).toHaveProperty('customer')
    expect(hit.headers['x-password']).toBe('open-sesame')
    expect(hit.body).not.toContain('"notes"')
    expect((await deliveries())[0]?.status).toBe('delivered')
  }))

it('retries a failure in 5 seconds, with the same message id', () =>
  withHook(async ({ boss, event, deliveries, jobs }) => {
    const db = getDb()
    answer = 500
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const second = (await deliveries()).find((d) => d.status === 'pending')
    if (!second) throw new Error('no delivery')
    jobs.length = 0
    await sendDelivery(db, boss, second.id, { allowPrivate: true })
    const retry = (await deliveries()).find((d) => d.id === second.id)
    expect(retry?.status).toBe('pending')
    expect(retry?.attempts).toBe(1)
    expect((jobs[0]?.options as { startAfter?: number })?.startAfter).toBe(RETRY_AFTER_S[0])

    answer = 200
    await sendDelivery(db, boss, second.id, { allowPrivate: true })
    const [a, b] = got.slice(-2)
    expect(a?.headers['webhook-id']).toBe(second.messageId)
    expect(b?.headers['webhook-id']).toBe(second.messageId)
  }))

it('switches off after the last retry, never deleted, and tells the owner', () =>
  withHook(async ({ boss, event, deliveries, state }) => {
    const db = getDb()
    answer = 500
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const last = (await deliveries()).find((d) => d.status === 'pending')
    if (!last) throw new Error('no delivery')
    await db.update(webhookDeliveries).set({ attempts: RETRY_AFTER_S.length }).where(eq(webhookDeliveries.id, last.id))
    await sendDelivery(db, boss, last.id, { allowPrivate: true })
    const off = await state()
    expect(off?.enabled).toBe(false)
    expect(off?.offReason).toBeTruthy()
    const told = await db.select().from(notifications).where(sql`${notifications.body} like ${OWNER_TOLD}`).limit(1)
    expect(told).toHaveLength(1)
  }))

it('switches off at once when the address answers “gone” (410)', () =>
  withHook(async ({ boss, event, deliveries, state }) => {
    const db = getDb()
    answer = 410
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const gone = (await deliveries()).find((d) => d.status === 'pending')
    if (!gone) throw new Error('no delivery')
    await sendDelivery(db, boss, gone.id, { allowPrivate: true })
    expect((await state())?.enabled).toBe(false)
  }))

it('refuses a private address outside tests, sending nothing', () =>
  withHook(async ({ boss, event, deliveries }) => {
    const db = getDb()
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const local = (await deliveries()).find((d) => d.status === 'pending')
    if (!local) throw new Error('no delivery')
    await sendDelivery(db, boss, local.id)
    expect(got).toHaveLength(0)
    const refused = (await deliveries()).find((d) => d.id === local.id)
    expect(refused?.status).toBe('pending')
    expect(refused?.error).toBeTruthy()
  }))
