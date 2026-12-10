import { remindForBooking } from '@harbor/ai'
import {
  and,
  BookingError,
  createBooking,
  type Db,
  eq,
  freeSlots,
  isNotNull,
  listBookings,
  products,
  updateBooking,
} from '@harbor/db'
import { log } from '@harbor/log'
import { createBookingBody, updateBookingBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** Bookings: the week's times, the services customers can book, open times, and booking, moving or cancelling. */
export function bookingRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()
  const refused = (err: unknown) => {
    if (err instanceof BookingError) return err.message
    throw err
  }

  app.get(
    '/',
    can('read', 'Order'),
    zValidator(
      'query',
      z.object({
        from: z.iso.datetime({ offset: true }),
        to: z.iso.datetime({ offset: true }),
        // One customer's bookings: their visits on the booking panel.
        contactId: z.uuid().optional(),
      }),
    ),
    async (c) => {
      const { from, to, contactId } = c.req.valid('query')
      return c.json(await listBookings(db, { from: new Date(from), until: new Date(to) }, contactId))
    },
  )

  // Products with a duration: what customers can book.
  app.get('/services', can('read', 'Order'), async (c) =>
    c.json(
      await db
        .select({ id: products.id, name: products.name, durationMinutes: products.durationMinutes })
        .from(products)
        .where(and(isNotNull(products.durationMinutes), eq(products.active, true)))
        .orderBy(products.name),
    ),
  )

  app.get('/slots', can('read', 'Order'), zValidator('query', z.object({ productId: z.uuid() })), async (c) => {
    try {
      return c.json((await freeSlots(db, c.req.valid('query').productId)).map((s) => s.toISOString()))
    } catch (err) {
      return c.json({ error: refused(err) }, 400)
    }
  })

  app.post('/', can('update', 'Order'), zValidator('json', createBookingBody), async (c) => {
    const body = c.req.valid('json')
    try {
      const row = await createBooking(db, { ...body, startsAt: new Date(body.startsAt) }, 'user')
      await remindForBooking(row.id).catch((err) => log.warn('[bookings] reminder', err))
      return c.json({ id: row.id }, 201)
    } catch (err) {
      return c.json({ error: refused(err) }, 409)
    }
  })

  app.patch('/:id', can('update', 'Order'), zValidator('json', updateBookingBody), async (c) => {
    const body = c.req.valid('json')
    try {
      await updateBooking(
        db,
        c.req.param('id'),
        { status: body.status, startsAt: body.startsAt ? new Date(body.startsAt) : undefined },
        'user',
      )
      await remindForBooking(c.req.param('id')).catch((err) => log.warn('[bookings] reminder', err))
      return c.json({ ok: true })
    } catch (err) {
      return c.json({ error: refused(err) }, 409)
    }
  })

  return app
}
