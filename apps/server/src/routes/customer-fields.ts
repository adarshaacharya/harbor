import { contacts, customerFields, type Db, eq, listCustomerFields, sql } from '@harbor/db'
import { type CustomerFieldItem, customerFieldBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const TAKEN = 'A field with that name already exists'

/** The shop's own customer fields. Deleting one clears its values from every customer. */
export function customerFieldRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Contact'), async (c) => {
    const fields = await listCustomerFields(db)
    // How many customers have a value, per field id.
    const { rows } = await db.execute<{ id: string; count: number }>(sql`
      select key as id, count(*)::int as count from ${contacts},
        jsonb_object_keys(coalesce(${contacts.attributes}->'fields', '{}'::jsonb) || ${contacts.privateFields}) key
      group by key`)
    const counts = new Map(rows.map((r) => [r.id, r.count]))
    return c.json(
      fields.map((f) => ({
        id: f.id,
        name: f.name,
        description: f.description,
        options: f.options,
        private: f.private,
        count: counts.get(f.id) ?? 0,
      })) satisfies CustomerFieldItem[],
    )
  })

  app.post('/', can('update', 'Workspace'), zValidator('json', customerFieldBody), async (c) => {
    const [created] = await db.insert(customerFields).values(c.req.valid('json')).onConflictDoNothing().returning()
    if (!created) return c.json({ error: TAKEN }, 409)
    return c.json(created, 201)
  })

  app.patch('/:id', can('update', 'Workspace'), zValidator('json', customerFieldBody.partial()), async (c) => {
    const updated = await db
      .update(customerFields)
      .set(c.req.valid('json'))
      .where(eq(customerFields.id, c.req.param('id')))
      .returning()
      .catch((err: { code?: string }) => (err.code === '23505' ? null : Promise.reject(err)))
    if (updated === null) return c.json({ error: TAKEN }, 409)
    if (!updated[0]) return c.json({ error: 'Field not found' }, 404)
    return c.json(updated[0])
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    const [deleted] = await db
      .delete(customerFields)
      .where(eq(customerFields.id, c.req.param('id')))
      .returning({ id: customerFields.id })
    if (!deleted) return c.json({ error: 'Field not found' }, 404)
    await db
      .update(contacts)
      .set({
        attributes: sql`${contacts.attributes} #- array['fields', ${deleted.id}]`,
        privateFields: sql`${contacts.privateFields} - ${deleted.id}::text`,
      })
      .where(sql`${contacts.attributes}->'fields' ? ${deleted.id} or ${contacts.privateFields} ? ${deleted.id}`)
    return c.body(null, 204)
  })

  return app
}
