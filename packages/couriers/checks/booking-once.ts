import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'

/**
 * A courier booking can't send two parcels: against a fake courier and made-up orders in the dev shop (removed
 * afterwards), with no real courier and no AI. Two bookings at once reach the courier once; a booking the courier
 * may have taken (no answer) stays claimed, tells the team once and refuses a second try until someone says it
 * isn't there; a plain refusal frees the order; a booking cut off by a stopped server is found by the sweep, once.
 * Writes what it saw to booking-once.report.json.
 *
 *   pnpm --filter @harbor/couriers check:booking
 */
type Mode = 'ok' | 'slow' | 'no-answer' | 'refused'
let mode: Mode = 'ok'
let calls = 0
let consignment = 5000

// Set before the plugs load: their HTTP client takes `fetch` when it's created.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  if (!request.url.includes('create_order')) return new Response('{}', { status: 404 })
  calls++
  if (mode === 'no-answer') throw new TypeError('fetch failed')
  if (mode === 'slow') await new Promise((r) => setTimeout(r, 300))
  const body =
    mode === 'refused'
      ? { status: 400, errors: { recipient_phone: ['Invalid phone'] } }
      : { status: 200, consignment: { consignment_id: ++consignment, status: 'in_review' } }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const {
  and,
  contacts,
  courierAccounts,
  encryptSecret,
  eq,
  getDb,
  getWorkspace,
  inArray,
  inShop,
  notifications,
  orders,
  sql,
} = await import('@harbor/db')
const { CourierError } = await import('../src/index.ts')
const { bookDelivery, BOOKING_UNFINISHED, findUnfinishedBookings } = await import('../src/service.ts')

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const outcome = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ value, error: null as Error | null }),
    (error: Error) => ({ value: null, error }),
  )
const actor = { ai: true, name: 'Booking check' } as const

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const [had] = await db.select().from(courierAccounts).where(eq(courierAccounts.courier, 'steadfast'))
  await db
    .insert(courierAccounts)
    .values({
      courier: 'steadfast',
      enabled: true,
      testMode: true,
      credentialsEncrypted: encryptSecret(JSON.stringify({ apiKey: 'k', secretKey: 's' })),
    })
    .onConflictDoUpdate({
      target: [courierAccounts.shopId, courierAccounts.courier],
      set: { enabled: true, credentialsEncrypted: encryptSecret(JSON.stringify({ apiKey: 'k', secretKey: 's' })) },
    })
  const [contact] = await db.insert(contacts).values({ name: 'Booking check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const made: string[] = []
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let next = rows[0]?.next ?? 1001
  const newOrder = async (values: Partial<typeof orders.$inferInsert> = {}) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: next++,
        contactId: contact.id,
        currency,
        subtotal: 1000,
        total: 1000,
        customerName: 'Check',
        phone: '+9779841234567',
        address: 'Jhamsikhel Road 4',
        city: 'Lalitpur',
        createdBy: 'ai',
        status: 'confirmed',
        confirmedAt: new Date(),
        paysOnDelivery: true,
        ...values,
      })
      .returning({ id: orders.id })
    if (!o) throw new Error('No order')
    made.push(o.id)
    return o.id
  }
  const read = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]
  const told = async (id: string) =>
    (
      await db
        .select({ body: notifications.body })
        .from(notifications)
        .where(and(eq(notifications.orderId, id), sql`${notifications.body} like '%didn’t finish%'`))
    ).length
  const users = (await db.execute<{ n: number }>(sql`select count(distinct user_id)::int as n from notifications`))
    .rows[0]?.n

  try {
    // 1. Two bookings of one order at the same moment.
    mode = 'slow'
    calls = 0
    const a = await newOrder()
    const both = await Promise.all([
      outcome(bookDelivery(db, a, 'steadfast', {}, actor)),
      outcome(bookDelivery(db, a, 'steadfast', {}, actor)),
    ])
    const one = await read(a)
    check(
      'two bookings at once reach the courier once',
      calls === 1 && both.filter((r) => r.value).length === 1 && one?.status === 'fulfilled',
      `courier calls ${calls}, booked ${both.filter((r) => r.value).length}, status ${one?.status}`,
    )
    check(
      'the second one is told it is already being booked',
      both.some((r) => r.error instanceof CourierError && /already being booked/.test(r.error.message)),
      both.map((r) => r.error?.message).join(' | '),
    )

    // 2. The courier doesn't answer: the parcel may exist.
    mode = 'no-answer'
    calls = 0
    const b = await newOrder()
    const lost = await outcome(bookDelivery(db, b, 'steadfast', {}, actor))
    const afterLost = await read(b)
    check(
      'no answer: unsure, order kept claimed and not sent',
      lost.error instanceof CourierError &&
        lost.error.unsure &&
        afterLost?.status === 'confirmed' &&
        afterLost.courierBookingAt !== null &&
        afterLost.courierStatus === BOOKING_UNFINISHED,
      `${lost.error?.message} · ${afterLost?.status} · ${afterLost?.courierStatus}`,
    )
    check('the team is told once', users === 0 || (await told(b)) === 1, `notifications ${await told(b)}`)
    mode = 'ok'
    calls = 0
    const again = await outcome(bookDelivery(db, b, 'steadfast', {}, actor))
    check('booking again is refused without calling the courier', Boolean(again.error) && calls === 0)
    const tooSoon = await outcome(bookDelivery(db, b, 'steadfast', { notBooked: true }, actor))
    check('"it isn’t there" right away is still refused (it may be in progress)', Boolean(tooSoon.error) && calls === 0)
    await db.update(orders).set({ courierBookingAt: sql`now() - interval '11 minutes'` }).where(eq(orders.id, b))
    const checked = await outcome(bookDelivery(db, b, 'steadfast', { notBooked: true }, actor))
    const afterChecked = await read(b)
    check(
      'after someone checked the portal it books, once',
      Boolean(checked.value) && calls === 1 && afterChecked?.status === 'fulfilled',
      `${checked.error?.message ?? ''} calls ${calls} status ${afterChecked?.status}`,
    )
    await findUnfinishedBookings(db)
    check('a sent order is never flagged as unfinished', (await told(b)) <= 1)

    // 3. A plain refusal: nothing was booked, so it may be tried again.
    mode = 'refused'
    calls = 0
    const c = await newOrder()
    const refused = await outcome(bookDelivery(db, c, 'steadfast', {}, actor))
    const afterRefused = await read(c)
    check(
      'a refusal frees the order',
      refused.error instanceof CourierError && !refused.error.unsure && afterRefused?.courierBookingAt === null,
      `${refused.error?.message} · claim ${afterRefused?.courierBookingAt}`,
    )
    mode = 'ok'
    const retried = await outcome(bookDelivery(db, c, 'steadfast', {}, actor))
    check('and the next try books it', Boolean(retried.value) && (await read(c))?.status === 'fulfilled')

    // 4. The server stopped mid-booking: claimed long ago, never finished.
    const d = await newOrder({ courierBookingAt: new Date(Date.now() - 20 * 60_000), courierPlug: 'steadfast' })
    const fresh = await newOrder({ courierBookingAt: new Date(), courierPlug: 'steadfast' })
    await findUnfinishedBookings(db)
    await findUnfinishedBookings(db)
    const swept = await read(d)
    check(
      'the sweep marks a cut-off booking, and tells the team once',
      swept?.courierStatus === BOOKING_UNFINISHED && (users === 0 || (await told(d)) === 1),
      `${swept?.courierStatus} · notifications ${await told(d)}`,
    )
    check('a booking still in progress is left alone', (await read(fresh))?.courierStatus !== BOOKING_UNFINISHED)
  } finally {
    await db.delete(notifications).where(inArray(notifications.orderId, made))
    await db.delete(orders).where(inArray(orders.id, made))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
    if (had) await db.update(courierAccounts).set(had).where(eq(courierAccounts.courier, 'steadfast'))
    else await db.delete(courierAccounts).where(eq(courierAccounts.courier, 'steadfast'))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./booking-once.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
