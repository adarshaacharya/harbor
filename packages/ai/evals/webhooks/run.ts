/**
 * Webhooks eval: a shop event reaches a webhook that wants it, signed the Standard Webhooks way (checked here with
 * plain HMAC, not the library that signed it), with the order's details and no notes; an event it didn't pick isn't
 * sent; a failure is retried with the same message id; "gone" (410) and running out of retries switch it off and
 * tell the owner; a private address is refused outside this test.
 *
 * A local receiver stands in for Zapier; the webhook and its log are removed afterwards.
 *
 *   pnpm --filter @omni/ai eval:webhooks
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { encryptSecret, eq, getDb, inShop, notifications, sql, webhookDeliveries, webhooks } from '@omni/db'
import { fanOutToWebhooks, RETRY_AFTER_S, sendDelivery } from '../../../../apps/worker/src/webhooks.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select o.shop_id as id from orders o join order_items i on i.order_id = o.id limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('The dev shop needs an order with items')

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
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`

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

const jobs: { data: unknown; options: unknown }[] = []
const boss = { send: async (_q: string, data: unknown, options: unknown) => jobs.push({ data, options }) } as never

await inShop(shop.id, async () => {
  let passed = 0
  let total = 0
  const check = (label: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
  }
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
  const deliveriesOf = () => db.select().from(webhookDeliveries).where(eq(webhookDeliveries.webhookId, hook.id))
  const state = async () => (await db.select().from(webhooks).where(eq(webhooks.id, hook.id)))[0]

  try {
    console.log('# Webhooks eval\n')
    const { rows: orders } = await db.execute<{ id: string; number: number }>(
      sql`select o.id, o.number from orders o where exists (select 1 from order_items i where i.order_id = o.id) limit 1`,
    )
    const order = orders[0]
    if (!order) throw new Error('no order')
    const event = (type: string) => ({
      id: randomUUID(),
      type,
      subjectId: order.id,
      summary: `Order #${order.number} ${type}`,
      data: null,
    })

    await fanOutToWebhooks(db, boss, event('order.paid'))
    check('an event it didn’t pick isn’t sent', (await deliveriesOf()).length === 0)

    await fanOutToWebhooks(db, boss, event('order.placed'))
    const [first] = await deliveriesOf()
    check('an event it picked is queued once', Boolean(first) && jobs.length === 1)
    if (!first) throw new Error('no delivery')

    await sendDelivery(db, boss, first.id, { allowPrivate: true })
    const hit = got[0]
    const body = hit ? JSON.parse(hit.body) : {}
    check(
      'it arrives, signed with the webhook’s secret',
      Boolean(hit) && signatureOk(secret, hit?.headers ?? {}, hit?.body ?? ''),
    )
    check(
      '...with the order, its items and the customer, and the password header',
      body.type === 'order.placed' &&
        body.data?.order?.number === order.number &&
        Array.isArray(body.data?.order?.items) &&
        body.data.order.items.length > 0 &&
        'customer' in body.data.order &&
        hit?.headers['x-password'] === 'open-sesame',
      hit?.body,
    )
    check('...and no internal notes', !hit?.body.includes('"notes"'))
    check('marked delivered', (await deliveriesOf())[0]?.status === 'delivered')

    // The receiver is down: retried later, with the same message id.
    answer = 500
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const second = (await deliveriesOf()).find((d) => d.status === 'pending')
    if (!second) throw new Error('no second delivery')
    jobs.length = 0
    await sendDelivery(db, boss, second.id, { allowPrivate: true })
    const retry = (await deliveriesOf()).find((d) => d.id === second.id)
    check(
      'a failure is retried in 5 seconds',
      retry?.status === 'pending' &&
        retry.attempts === 1 &&
        (jobs[0]?.options as { startAfter?: number })?.startAfter === RETRY_AFTER_S[0],
      JSON.stringify(retry),
    )
    answer = 200
    await sendDelivery(db, boss, second.id, { allowPrivate: true })
    const [a, b] = got.slice(-2)
    check(
      '...and the retry has the same message id',
      Boolean(a && b) &&
        a?.headers['webhook-id'] === b?.headers['webhook-id'] &&
        a?.headers['webhook-id'] === second.messageId,
    )

    // Out of retries: switched off, and the owner told.
    answer = 500
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const last = (await deliveriesOf()).find((d) => d.status === 'pending')
    if (!last) throw new Error('no third delivery')
    await db.update(webhookDeliveries).set({ attempts: RETRY_AFTER_S.length }).where(eq(webhookDeliveries.id, last.id))
    await sendDelivery(db, boss, last.id, { allowPrivate: true })
    const off = await state()
    const [told] = await db
      .select()
      .from(notifications)
      .where(sql`${notifications.body} like ${'Webhook to 127.0.0.1%'}`)
      .limit(1)
    check(
      'after the last retry it’s switched off, never deleted, and the owner is told',
      off?.enabled === false && Boolean(off.offReason) && Boolean(told),
      JSON.stringify(off),
    )

    // Back on; the address answers "gone": switched off at once.
    await db.update(webhooks).set({ enabled: true, offReason: null }).where(eq(webhooks.id, hook.id))
    answer = 410
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const gone = (await deliveriesOf()).find((d) => d.status === 'pending')
    if (gone) await sendDelivery(db, boss, gone.id, { allowPrivate: true })
    check('“gone” (410) switches it off right away', (await state())?.enabled === false)

    // Outside this test, a private address is refused before anything is sent.
    await db.update(webhooks).set({ enabled: true, offReason: null }).where(eq(webhooks.id, hook.id))
    answer = 200
    await fanOutToWebhooks(db, boss, event('order.placed'))
    const local = (await deliveriesOf()).find((d) => d.status === 'pending')
    const before = got.length
    if (local) await sendDelivery(db, boss, local.id)
    const refused = (await deliveriesOf()).find((d) => d.id === local?.id)
    check(
      'a private address is refused, nothing sent',
      got.length === before && refused?.status === 'pending' && Boolean(refused.error),
      refused?.error ?? '',
    )
  } finally {
    await db.delete(webhooks).where(eq(webhooks.id, hook.id))
    await db.delete(notifications).where(sql`${notifications.body} like ${'Webhook to 127.0.0.1%'}`)
    server.close()
  }
  recordEval('webhooks', 'webhooks', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
