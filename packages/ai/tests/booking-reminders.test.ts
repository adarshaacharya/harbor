/**
 * Booking reminders. Ways they could go wrong: none is set for a booking made in a chat; it's set for the wrong time
 * (it waits until the day before); a moved booking keeps its old reminder; a cancelled one still reminds. No AI: the
 * reminder only waits here, and ending it sends nothing.
 */
import { and, bookings, conversations, eq, getDb, goals, products, routines } from '@harbor/db'
import { expect, it } from 'vitest'
import { remindForBooking } from '../src/index.ts'
import { requestRoutine } from '../src/routines/follow-up.ts'
import { addRoutineFromTemplate } from '../src/routines/run.ts'
import { ROUTINE_TEMPLATES } from '../src/routines/templates.ts'
import { inDevShop } from './shop.ts'

const DAY = 86_400_000

it('waits until the day before, follows a move, and ends on cancel', () =>
  inDevShop(async () => {
    const db = getDb()
    const template = ROUTINE_TEMPLATES.find((t) => t.key === 'booking-reminder')
    const added = (await requestRoutine('booking.made')) ? null : template && (await addRoutineFromTemplate(template))
    const [chat] = await db
      .select({ id: conversations.id, contactId: conversations.contactId })
      .from(conversations)
      .limit(1)
    const [service] = await db.insert(products).values({ name: 'Zz reminder test', durationMinutes: 30 }).returning()
    if (!chat || !service) throw new Error('setup failed')
    const at = (days: number) => new Date(Math.ceil((Date.now() + days * DAY) / 60_000) * 60_000)
    const [booking] = await db
      .insert(bookings)
      .values({
        productId: service.id,
        contactId: chat.contactId,
        conversationId: chat.id,
        startsAt: at(3),
        endsAt: at(3.1),
        by: 'user',
      })
      .returning()
    if (!booking) throw new Error('setup failed')
    const active = () =>
      db
        .select()
        .from(goals)
        .where(and(eq(goals.bookingId, booking.id), eq(goals.status, 'active')))
    try {
      await remindForBooking(booking.id)
      const [first] = await active()
      expect(first?.nextCheckAt?.getTime()).toBe(booking.startsAt.getTime() - DAY)

      await db
        .update(bookings)
        .set({ startsAt: at(5), endsAt: at(5.1) })
        .where(eq(bookings.id, booking.id))
      await remindForBooking(booking.id)
      const now = await active()
      expect(now).toHaveLength(1)
      expect(now[0]?.id).not.toBe(first?.id)

      await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, booking.id))
      await remindForBooking(booking.id)
      expect(await active()).toHaveLength(0)
    } finally {
      await db.delete(goals).where(eq(goals.bookingId, booking.id))
      await db.delete(bookings).where(eq(bookings.id, booking.id))
      await db.delete(products).where(eq(products.id, service.id))
      if (added) await db.delete(routines).where(eq(routines.id, added.id))
    }
  }))
