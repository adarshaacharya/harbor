/**
 * The sales agent's booking tools, called directly (no AI). Ways they could go wrong: offering a time that isn't open;
 * booking a time that isn't open; booking before the shop's questions are answered; changing another customer's
 * booking; a cancelled booking still listed as upcoming.
 * Runs on its own test service and customer, removed afterwards.
 */

import { bookings, contacts, eq, getDb, products, productVariants } from '@harbor/db'
import { RequestContext } from '@mastra/core/request-context'
import { expect, it } from 'vitest'
import { bookTool, changeBookingTool, findBookingTimesTool, myBookingsTool } from '../src/booking-tools.ts'
import { inDevShop } from './shop.ts'

type Run = { execute?: (input: never, context: never) => Promise<unknown> }
const call = <T>(tool: Run, input: object, contactId?: string) => {
  const requestContext = new RequestContext()
  if (contactId) requestContext.set('contactId', contactId)
  return tool.execute?.(input as never, { requestContext } as never) as Promise<T>
}

it('finds open times, asks the shop’s questions first, books, and changes only the customer’s own booking', () =>
  inDevShop(async () => {
    const db = getDb()
    const name = `Zz test fitting ${crypto.randomUUID().slice(0, 6)}`
    const [service] = await db
      .insert(products)
      .values({ name, durationMinutes: 30, bookingQuestions: ['Event date?'] })
      .returning({ id: products.id })
    const [mine] = await db.insert(contacts).values({ name: 'Test Booker' }).returning({ id: contacts.id })
    const [other] = await db.insert(contacts).values({ name: 'Someone Else' }).returning({ id: contacts.id })
    if (!service || !mine || !other) throw new Error('setup failed')
    await db.insert(productVariants).values({ productId: service.id, price: 100, stock: 0 })
    try {
      const found = await call<{ ok: boolean; times: { id: string }[] }>(findBookingTimesTool, { service: name })
      expect(found.ok).toBe(true)
      const [first, second] = found.times
      if (!first || !second) throw new Error('expected open times')

      // A time that isn't open is refused, even when the model makes one up.
      const madeUp = await call<{ ok: boolean }>(bookTool, { service: name, time: '2026-01-01T03:00:00.000Z' }, mine.id)
      expect(madeUp.ok).toBe(false)

      // The shop's question comes first: without its answer, nothing is booked.
      const unasked = await call<{ ok: boolean; error: string }>(bookTool, { service: name, time: first.id }, mine.id)
      expect(unasked).toMatchObject({ ok: false, error: 'Ask the customer first: Event date?' })
      const answered = { service: name, time: first.id, answers: { 'Event date?': '12 Dec' } }
      expect((await call<{ ok: boolean }>(bookTool, answered, mine.id)).ok).toBe(true)
      const [saved] = await db.select({ note: bookings.note }).from(bookings).where(eq(bookings.productId, service.id))
      expect(saved?.note).toBe('Event date? 12 Dec')
      // The same time is no longer offered.
      const after = await call<{ times: { id: string }[] }>(findBookingTimesTool, { service: name })
      expect(after.times.some((t) => t.id === first.id)).toBe(false)

      const { bookings: list } = await call<{ bookings: { id: string }[] }>(myBookingsTool, {}, mine.id)
      const booking = list[0]?.id ?? ''
      // Another customer can't touch it.
      expect((await call<{ ok: boolean }>(changeBookingTool, { booking, cancel: true }, other.id)).ok).toBe(false)
      expect((await call<{ ok: boolean }>(changeBookingTool, { booking, time: second.id }, mine.id)).ok).toBe(true)
      expect((await call<{ ok: boolean }>(changeBookingTool, { booking, cancel: true }, mine.id)).ok).toBe(true)
      expect((await call<{ bookings: unknown[] }>(myBookingsTool, {}, mine.id)).bookings).toHaveLength(0)
    } finally {
      await db.delete(bookings).where(eq(bookings.productId, service.id))
      await db.delete(products).where(eq(products.id, service.id))
      await db.delete(contacts).where(eq(contacts.id, mine.id))
      await db.delete(contacts).where(eq(contacts.id, other.id))
    }
  }))
