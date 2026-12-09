import { type BookingItem, type BookingStatus, openSlots } from '@harbor/shared'
import { and, asc, eq, gt, gte, isNotNull, lt, ne, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { getWorkspace } from './routing.ts'
import { bookings, contacts, products } from './schema.ts'
import { requireShopId } from './tenant.ts'

/** Something about a booking that can't be done, said so the teammate or the AI can act on it. */
export class BookingError extends Error {}

/** How soon a customer can book from now, so a slot never starts while they're still reading. */
const NOTICE_MS = 60 * 60_000
/** How far ahead open times are offered. */
const AHEAD_DAYS = 14

/** A service: an active product with a duration. */
async function serviceOf(db: Db, productId: string) {
  const [service] = await db
    .select({ id: products.id, name: products.name, duration: products.durationMinutes, active: products.active })
    .from(products)
    .where(eq(products.id, productId))
  if (!service?.duration || !service.active) throw new BookingError('That isn’t a service customers can book')
  return { ...service, duration: service.duration }
}

/** Booked times between two moments, except one being moved. */
async function busyBetween(db: Db, from: Date, until: Date, except?: string) {
  return db
    .select({ start: bookings.startsAt, end: bookings.endsAt })
    .from(bookings)
    .where(
      and(
        eq(bookings.status, 'booked'),
        lt(bookings.startsAt, until),
        gt(bookings.endsAt, from),
        except ? ne(bookings.id, except) : undefined,
      ),
    )
}

/** Open start times for a service over the next two weeks, in the shop's hours, around what's already booked. */
export async function freeSlots(db: Db, productId: string, now = new Date(), except?: string) {
  const service = await serviceOf(db, productId)
  const { timezone, businessHours } = await getWorkspace(db)
  const from = new Date(now.getTime() + NOTICE_MS)
  const until = new Date(now.getTime() + AHEAD_DAYS * 86_400_000)
  return openSlots({
    hours: businessHours.days,
    timezone,
    durationMinutes: service.duration,
    busy: await busyBetween(db, from, until, except),
    from,
    until,
  })
}

/** Holds the shop's bookings for the rest of the transaction, so checking a time and saving it can't interleave. */
const lockBookings = (tx: Db) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bookings:${requireShopId()}`}))`)

/** Whether a service can start at this moment: one of its open times right now. */
async function assertOpen(db: Db, productId: string, startsAt: Date, except?: string) {
  const open = await freeSlots(db, productId, new Date(), except)
  if (!open.some((s) => s.getTime() === startsAt.getTime()))
    throw new BookingError('That time isn’t free. Pick one of the open times.')
}

const toItem = (
  b: typeof bookings.$inferSelect,
  service: { id: string; name: string },
  customer: { id: string; name: string | null },
): BookingItem => ({
  id: b.id,
  service,
  customer,
  conversationId: b.conversationId,
  startsAt: b.startsAt.toISOString(),
  endsAt: b.endsAt.toISOString(),
  status: b.status,
  note: b.note,
  by: b.by,
  moved: Boolean(b.movedAt),
})

/** Bookings that start in a window, earliest first (all statuses, so cancelled ones show struck through). */
export async function listBookings(db: Db, window: { from: Date; until: Date }, contactId?: string) {
  const rows = await db
    .select({ b: bookings, serviceName: products.name, customerName: contacts.name })
    .from(bookings)
    .innerJoin(products, eq(products.id, bookings.productId))
    .innerJoin(contacts, eq(contacts.id, bookings.contactId))
    .where(
      and(
        gte(bookings.startsAt, window.from),
        lt(bookings.startsAt, window.until),
        contactId ? eq(bookings.contactId, contactId) : undefined,
      ),
    )
    .orderBy(asc(bookings.startsAt))
  return rows.map((r) =>
    toItem(r.b, { id: r.b.productId, name: r.serviceName }, { id: r.b.contactId, name: r.customerName }),
  )
}

/** Books a service at one of its open times; refuses a time that isn't open (taken, closed, too soon). */
export async function createBooking(
  db: Db,
  input: { productId: string; contactId: string; conversationId?: string | null; startsAt: Date; note?: string },
  by: 'ai' | 'user',
) {
  const service = await serviceOf(db, input.productId)
  // One booking at a time per shop, so two can't take the same time between the check and the save.
  return db.transaction(async (tx) => {
    await lockBookings(tx as unknown as Db)
    await assertOpen(tx as unknown as Db, input.productId, input.startsAt)
    const [row] = await tx
      .insert(bookings)
      .values({
        productId: service.id,
        contactId: input.contactId,
        conversationId: input.conversationId ?? null,
        startsAt: input.startsAt,
        endsAt: new Date(input.startsAt.getTime() + service.duration * 60_000),
        note: input.note ?? null,
        by,
      })
      .returning()
    if (!row) throw new BookingError('Could not save the booking')
    return row
  })
}

/** Moves a booking to another open time, or sets how it stands (cancelled, done, no show). */
export async function updateBooking(
  db: Db,
  id: string,
  change: { startsAt?: Date; status?: BookingStatus },
  by: 'ai' | 'user',
) {
  // The same lock as a new booking, so a move can't take a time someone is booking right now.
  return db.transaction(async (tx) => {
    await lockBookings(tx as unknown as Db)
    const [current] = await tx.select().from(bookings).where(eq(bookings.id, id))
    if (!current) throw new BookingError('That booking is gone')
    const set: Partial<typeof bookings.$inferInsert> = {}
    if (change.startsAt && change.startsAt.getTime() !== current.startsAt.getTime()) {
      if (current.status !== 'booked') throw new BookingError('Only a booking that’s still on can move')
      await assertOpen(tx as unknown as Db, current.productId, change.startsAt, current.id)
      const length = current.endsAt.getTime() - current.startsAt.getTime()
      Object.assign(set, {
        startsAt: change.startsAt,
        endsAt: new Date(change.startsAt.getTime() + length),
        movedAt: new Date(),
        reminderSentAt: null,
        by,
      })
    }
    if (change.status && change.status !== current.status) set.status = change.status
    if (Object.keys(set).length === 0) return current
    const [row] = await tx.update(bookings).set(set).where(eq(bookings.id, id)).returning()
    return row ?? current
  })
}

/** Whether the shop has a service customers can book (an active product with a booking length). */
export async function hasServices(db: Db) {
  const [row] = await db
    .select({ id: products.id })
    .from(products)
    .where(and(isNotNull(products.durationMinutes), eq(products.active, true)))
    .limit(1)
  return Boolean(row)
}
