import {
  type Db,
  DiscountCodeTaken,
  deleteDiscountCode,
  listDiscountCodes,
  pointsCard,
  referralCodeFor,
  referralOffer,
  saveDiscountCode,
  savePointsCard,
  saveReferralOffer,
  saveStampCard,
  stampCard,
} from '@harbor/db'
import { discountCodeBody, pointsCardBody, referralOfferBody, stampCardBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** The shop's own discount codes. They change what customers pay, so only owners and admins make them. */
export function discountRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Order'), async (c) => c.json(await listDiscountCodes(db)))

  // Refer a friend: the offer, or null when it's off.
  app.get('/referral', can('read', 'Order'), async (c) => c.json({ offer: await referralOffer(db) }))
  app.put(
    '/referral',
    can('update', 'Workspace'),
    zValidator('json', z.object({ offer: referralOfferBody.nullable() })),
    async (c) => {
      const { offer } = c.req.valid('json')
      await saveReferralOffer(db, offer)
      return c.json({ offer })
    },
  )

  // Stamp card: every Nth order earns a thank-you the owner approves; null when off.
  app.get('/stamps', can('read', 'Order'), async (c) => c.json({ card: await stampCard(db) }))
  app.put(
    '/stamps',
    can('update', 'Workspace'),
    zValidator('json', z.object({ card: stampCardBody.nullable() })),
    async (c) => {
      const { card } = c.req.valid('json')
      await saveStampCard(db, card)
      return c.json({ card })
    },
  )

  // Points: one per amount spent, each worth an amount off later; using them waits for the owner. Null when off.
  app.get('/points', can('read', 'Order'), async (c) => c.json({ card: await pointsCard(db) }))
  app.put(
    '/points',
    can('update', 'Workspace'),
    zValidator('json', z.object({ card: pointsCardBody.nullable() })),
    async (c) => {
      const { card } = c.req.valid('json')
      await savePointsCard(db, card)
      return c.json({ card })
    },
  )

  const save = async (body: Parameters<typeof saveDiscountCode>[1], id?: string) => {
    try {
      return { row: await saveDiscountCode(db, body, id) }
    } catch (err) {
      if (err instanceof DiscountCodeTaken) return { error: err.message }
      throw err
    }
  }

  app.post('/', can('update', 'Workspace'), zValidator('json', discountCodeBody), async (c) => {
    const { row, error } = await save(c.req.valid('json'))
    if (error) return c.json({ error }, 409)
    return c.json(row, 201)
  })

  app.put('/:id', can('update', 'Workspace'), zValidator('json', discountCodeBody), async (c) => {
    const { row, error } = await save(c.req.valid('json'), c.req.param('id'))
    if (error) return c.json({ error }, 409)
    if (!row) return c.json({ error: 'Code not found' }, 404)
    return c.json(row)
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await deleteDiscountCode(db, c.req.param('id'))
    return c.body(null, 204)
  })

  // A customer's own refer-a-friend code, for the team to give them by hand (the AI gives it in chat).
  app.post('/referral/code', can('read', 'Order'), zValidator('json', z.object({ contactId: z.uuid() })), async (c) => {
    const mine = await referralCodeFor(db, c.req.valid('json').contactId)
    if (!mine) return c.json({ error: 'Turn on refer a friend first' }, 409)
    return c.json({ code: mine.code })
  })

  return app
}
