import { zValidator } from '@hono/zod-validator'
import { contacts, type Db, eq, getCustomerProfile } from '@omni/db'
import { updateContactBody } from '@omni/shared'
import { Hono } from 'hono'

export function contactRoutes({ db }: { db: Db }) {
  const app = new Hono()

  app.get('/:id', async (c) => {
    const profile = await getCustomerProfile(db, c.req.param('id'))
    if (!profile) return c.json({ error: 'Contact not found' }, 404)
    return c.json(profile)
  })

  // Staff edits replace each given field as-is (unlike the AI tool, which appends).
  app.patch('/:id', zValidator('json', updateContactBody), async (c) => {
    const id = c.req.param('id')
    const { name, phone, email, ...attributes } = c.req.valid('json')
    const current = await getCustomerProfile(db, id)
    if (!current) return c.json({ error: 'Contact not found' }, 404)

    await db
      .update(contacts)
      .set({
        attributes: { ...current.attributes, ...attributes },
        ...(name !== undefined && { name }),
        ...(phone !== undefined && { phone }),
        ...(email !== undefined && { email }),
      })
      .where(eq(contacts.id, id))
    return c.json(await getCustomerProfile(db, id))
  })

  return app
}
