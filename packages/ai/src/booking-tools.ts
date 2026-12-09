import {
  BookingError,
  bookings,
  createBooking,
  eq,
  freeSlots,
  getDb,
  getWorkspace,
  listBookings,
  searchProducts,
  updateBooking,
} from '@harbor/db'
import { createTool, type ToolExecutionContext } from '@mastra/core/tools'
import { z } from 'zod'
import { remindForBooking } from './routines/follow-up.ts'

/**
 * The sales agent's bookings: find open times for a service, book one, and see, move or cancel the customer's own.
 * Only open times can be booked (checked in code, under a lock), and only this chat's customer's bookings change.
 */

type ToolContext = ToolExecutionContext<unknown, unknown>
const get = (context: ToolContext, key: string) => {
  const value = context.requestContext?.get(key)
  return typeof value === 'string' ? value : undefined
}
const isTest = (context: ToolContext) => context.requestContext?.get('test') === true

/** A time as the customer reads it, on the shop's clock: "Mon 23 Nov, 10:00". */
async function shopClock() {
  const { timezone } = await getWorkspace(getDb())
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  return (at: Date) => format.format(at)
}

/** The service a customer named: the best-matching active product with a booking length. */
async function serviceNamed(name: string) {
  const found = await searchProducts(getDb(), name, 5)
  const ids = found.map((p) => p.id)
  if (ids.length === 0) return undefined
  const rows = await getDb().query.products.findMany({
    where: (p, { inArray, isNotNull, and }) => and(inArray(p.id, ids), isNotNull(p.durationMinutes)),
    columns: { id: true, name: true, durationMinutes: true, bookingQuestions: true },
  })
  return ids.map((id) => rows.find((r) => r.id === id)).find(Boolean)
}

export const findBookingTimesTool = createTool({
  id: 'find-booking-times',
  description:
    'Open times for a service the customer wants to book (a haircut, a fitting). Offer two or three that suit them; ' +
    'never offer a time this does not list.',
  inputSchema: z.object({
    service: z.string().min(2).describe('The service, as named in the catalogue'),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    service: z.string().optional(),
    minutes: z.number().optional(),
    ask: z.array(z.string()).optional().describe('Ask the customer each of these before booking'),
    times: z.array(z.object({ id: z.string(), when: z.string() })).optional(),
    error: z.string().optional(),
  }),
  execute: async ({ service }) => {
    const found = await serviceNamed(service)
    if (!found?.durationMinutes) return { ok: false, error: `No bookable service matches “${service}”` }
    const clock = await shopClock()
    const slots = await freeSlots(getDb(), found.id)
    if (slots.length === 0) return { ok: false, error: 'No open times in the next two weeks; offer to ask the team' }
    return {
      ok: true,
      service: found.name,
      minutes: found.durationMinutes,
      ask: found.bookingQuestions,
      times: slots.slice(0, 12).map((s) => ({ id: s.toISOString(), when: clock(s) })),
    }
  },
})

export const bookTool = createTool({
  id: 'book-appointment',
  description:
    'Books the customer for a service at one of the open times from find-booking-times, once they chose it. ' +
    'Tell them the day and time it is booked for.',
  inputSchema: z.object({
    service: z.string().min(2),
    time: z.string().describe('The id of the chosen time from find-booking-times'),
    note: z.string().max(300).optional().describe('Anything the shop should know, in a few words'),
    answers: z
      .record(z.string(), z.string())
      .optional()
      .describe('The customer’s answer to each question find-booking-times said to ask, keyed by the question'),
  }),
  outputSchema: z.object({ ok: z.boolean(), booked: z.string().optional(), error: z.string().optional() }),
  execute: async ({ service, time, note, answers }, context) => {
    if (isTest(context)) return { ok: true, booked: time }
    const contactId = get(context, 'contactId')
    if (!contactId) return { ok: false, error: 'Not in a customer chat' }
    const found = await serviceNamed(service)
    if (!found) return { ok: false, error: `No bookable service matches “${service}”` }
    // The shop's questions come first: checked here, not left to the model.
    const missing = found.bookingQuestions.filter((q) => !answers?.[q]?.trim())
    if (missing.length) return { ok: false, error: `Ask the customer first: ${missing.join(' · ')}` }
    const told = found.bookingQuestions.map((q) => `${q} ${answers?.[q]?.trim()}`)
    try {
      const row = await createBooking(
        getDb(),
        {
          productId: found.id,
          contactId,
          conversationId: get(context, 'conversationId'),
          startsAt: new Date(time),
          note: [...told, note].filter(Boolean).join('\n') || undefined,
        },
        'ai',
      )
      await remindForBooking(row.id).catch(() => undefined)
      return { ok: true, booked: (await shopClock())(row.startsAt) }
    } catch (err) {
      if (err instanceof BookingError) return { ok: false, error: err.message }
      throw err
    }
  },
})

export const myBookingsTool = createTool({
  id: 'my-bookings',
  description: 'The customer’s upcoming bookings, to remind them, move one or cancel one.',
  inputSchema: z.object({}),
  outputSchema: z.object({
    bookings: z.array(z.object({ id: z.string(), service: z.string(), when: z.string() })),
  }),
  execute: async (_input, context) => {
    const contactId = get(context, 'contactId')
    if (!contactId) return { bookings: [] }
    const clock = await shopClock()
    const upcoming = await listBookings(
      getDb(),
      { from: new Date(), until: new Date(Date.now() + 90 * 86_400_000) },
      contactId,
    )
    return {
      bookings: upcoming
        .filter((b) => b.status === 'booked')
        .map((b) => ({ id: b.id, service: b.service.name, when: clock(new Date(b.startsAt)) })),
    }
  },
})

export const changeBookingTool = createTool({
  id: 'change-booking',
  description:
    'Moves one of the customer’s bookings (from my-bookings) to an open time from find-booking-times, or cancels it ' +
    'when they ask. Only their own bookings.',
  inputSchema: z.object({
    booking: z.string().describe('The id from my-bookings'),
    time: z.string().optional().describe('The new time’s id from find-booking-times; leave out to cancel'),
    cancel: z.boolean().optional(),
  }),
  outputSchema: z.object({ ok: z.boolean(), done: z.string().optional(), error: z.string().optional() }),
  execute: async ({ booking, time, cancel }, context) => {
    if (isTest(context)) return { ok: true, done: cancel ? 'Cancelled' : 'Moved' }
    const contactId = get(context, 'contactId')
    const [row] = await getDb().select().from(bookings).where(eq(bookings.id, booking))
    if (!row || row.contactId !== contactId) return { ok: false, error: 'That isn’t one of this customer’s bookings' }
    if (!cancel && !time) return { ok: false, error: 'Give the new time, or cancel' }
    try {
      const changed = await updateBooking(
        getDb(),
        booking,
        cancel ? { status: 'cancelled' } : { startsAt: new Date(time ?? '') },
        'ai',
      )
      await remindForBooking(booking).catch(() => undefined)
      return { ok: true, done: cancel ? 'Cancelled' : `Moved to ${(await shopClock())(changed.startsAt)}` }
    } catch (err) {
      if (err instanceof BookingError) return { ok: false, error: err.message }
      throw err
    }
  },
})

export const bookingTools = {
  findBookingTimesTool,
  bookTool,
  myBookingsTool,
  changeBookingTool,
}

/** The booking tools' ids, for the filters that switch them on and off. */
export const BOOKING_TOOL_IDS = new Set<string>(Object.values(bookingTools).map((t) => t.id))
