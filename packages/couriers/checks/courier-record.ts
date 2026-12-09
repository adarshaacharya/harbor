/**
 * How each courier has delivered for a shop, read from its own orders, with made-up orders in the dev shop (removed
 * afterwards) and no courier or AI: delivered and came-back shares of the parcels that settled, the usual days to
 * deliver, the order's town once enough parcels settled there (any spelling of it), all areas otherwise, parcels
 * older than six months left out, and another shop's parcels never counted. Writes courier-record.report.json.
 *
 *   pnpm --filter @harbor/couriers check:courier-record
 */

import { writeFileSync } from 'node:fs'
import { contacts, eq, getDb, inArray, inShop, orders, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { courierRecord, recordLine } from '../src/record.ts'

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 2`)
const [shop, otherShop] = shops
if (!shop) throw new Error('No shop in the dev database')

const DAY = 86_400_000
const now = new Date()
const ago = (days: number) => new Date(now.getTime() - days * DAY)
// Names no real courier has, so the shop's own orders don't mix in.
const FAST = 'Record check fast'
const SLOW = 'Record check slow'

/** A sent parcel: delivered after `days`, came back, or still on its way. */
type Parcel = { courier: string; city: string; sentDaysAgo: number; delivered?: number; returned?: boolean }
const parcels: Parcel[] = [
  // Fast in Pokhara: 6 delivered (usually 2 days), 1 back, 1 on its way: 7 settled, enough for the town.
  ...[1, 2, 2, 3, 2, 2].map((d) => ({ courier: FAST, city: 'Pokhara', sentDaysAgo: 20, delivered: d })),
  { courier: FAST, city: ' pokhara ', sentDaysAgo: 20, returned: true },
  { courier: FAST, city: 'Pokhara', sentDaysAgo: 1 },
  // Fast elsewhere: 2 delivered next day.
  ...[1, 1].map((d) => ({ courier: FAST, city: 'Kathmandu', sentDaysAgo: 10, delivered: d })),
  // Sent seven months ago: too old to count.
  { courier: FAST, city: 'Pokhara', sentDaysAgo: 210, returned: true },
  // Slow in Pokhara: 2 delivered in 6 days, 2 back: 4 settled, too few, so all areas.
  ...[6, 6].map((d) => ({ courier: SLOW, city: 'Pokhara', sentDaysAgo: 30, delivered: d })),
  { courier: SLOW, city: 'Pokhara', sentDaysAgo: 30, returned: true },
  { courier: SLOW, city: 'Pokhara', sentDaysAgo: 30, returned: true },
  ...[4, 4, 4].map((d) => ({ courier: SLOW, city: 'Kathmandu', sentDaysAgo: 30, delivered: d })),
]

/** Inserts parcels as sent orders in the current shop; returns their ids and the contact's. */
async function insert(list: Parcel[]) {
  const [contact] = await db.insert(contacts).values({ name: 'Courier record check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  let number = rows[0]?.next ?? 1001
  const ids: string[] = []
  for (const p of list) {
    const sent = ago(p.sentDaysAgo)
    const [order] = await db
      .insert(orders)
      .values({
        number: number++,
        contactId: contact.id,
        currency: 'NPR',
        subtotal: 1500,
        total: 1500,
        createdBy: 'ai',
        status: 'fulfilled',
        fulfilledAt: sent,
        courier: p.courier,
        city: p.city,
        deliveredAt: p.delivered ? new Date(sent.getTime() + p.delivered * DAY) : null,
        returnedAt: p.returned ? new Date(sent.getTime() + 5 * DAY) : null,
      })
      .returning({ id: orders.id })
    if (order) ids.push(order.id)
  }
  return { contactId: contact.id, ids }
}

async function remove(made: { contactId: string; ids: string[] }) {
  await db.delete(orders).where(inArray(orders.id, made.ids))
  await db.delete(contacts).where(eq(contacts.id, made.contactId))
}

// Another shop's parcels with the same courier name: never in this shop's record.
const elsewhere = otherShop
  ? await inShop(otherShop.id, () =>
      insert(Array.from({ length: 5 }, () => ({ courier: FAST, city: 'Pokhara', sentDaysAgo: 5, returned: true }))),
    )
  : null

try {
  await inShop(shop.id, async () => {
    const made = await insert(parcels)
    try {
      const pick = (records: Awaited<ReturnType<typeof courierRecord>>, name: string) =>
        records.find((r) => r.courier === name)

      const pokhara = await courierRecord(db, 'POKHARA', now)
      const fast = pick(pokhara, FAST)
      check(
        'enough settled parcels in the town: its own record, whatever the spelling',
        fast?.town === 'POKHARA' && fast.sent === 8 && fast.delivered === 6 && fast.returned === 1,
        JSON.stringify(fast),
      )
      check(
        'shares are of settled parcels; usual days is the middle delivery',
        fast?.deliveredPct === 86 && fast.returnedPct === 14 && fast.usualDays === 2,
        JSON.stringify(fast),
      )
      const slow = pick(pokhara, SLOW)
      check(
        'too few settled in the town: all areas instead',
        slow?.town === null &&
          slow.sent === 7 &&
          slow.deliveredPct === 71 &&
          slow.returnedPct === 29 &&
          slow.usualDays === 4,
        JSON.stringify(slow),
      )
      const all = pick(await courierRecord(db, null, now), FAST)
      check(
        'no town: all areas, and parcels older than six months left out',
        all?.town === null && all.sent === 10 && all.returned === 1,
        JSON.stringify(all),
      )
      check(
        otherShop ? 'another shop’s parcels are not counted' : 'another shop’s parcels are not counted (one shop only)',
        !otherShop || all?.returned === 1,
        JSON.stringify(all),
      )
      const line = fast ? recordLine(fast) : ''
      check(
        'one line says it plainly',
        line === `${FAST}, in POKHARA: 8 sent, 86% delivered, usually in 2 days, 14% came back`,
        line,
      )
      const town = await courierRecord(db, 'Dhangadhi', now)
      check(
        'a town with no parcels: all areas',
        pick(town, FAST)?.town === null && pick(town, FAST)?.sent === 10,
        JSON.stringify(pick(town, FAST)),
      )
    } finally {
      await remove(made)
    }
  })
} finally {
  if (otherShop && elsewhere) await inShop(otherShop.id, () => remove(elsewhere))
}

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./courier-record.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
