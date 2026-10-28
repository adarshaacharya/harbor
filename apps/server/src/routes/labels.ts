import { zValidator } from '@hono/zod-validator'
import { conversations, type Db, eq, labels, sql } from '@omni/db'
import { type LabelItem, labelBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const NEEDS_DESCRIPTION = 'Describe when the label applies, so the AI knows when to add it'

/** Label settings. Renames and deletes are applied to every conversation that uses the label. */
export function labelRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Label'), async (c) => {
    const rows = await db
      .select({
        id: labels.id,
        name: labels.name,
        color: labels.color,
        description: labels.description,
        autoApply: labels.autoApply,
        createdBy: sql<'user' | 'ai'>`case when ${labels.createdBy} = 'ai' then 'ai' else 'user' end`,
        count: sql<number>`(select count(*)::int from ${conversations} where ${labels.name} = any(${conversations.labels}))`,
      })
      .from(labels)
      .orderBy(labels.name)
    return c.json(rows satisfies LabelItem[])
  })

  app.post('/', can('create', 'Label'), zValidator('json', labelBody), async (c) => {
    if (c.req.valid('json').autoApply && !c.req.valid('json').description)
      return c.json({ error: NEEDS_DESCRIPTION }, 400)
    const [created] = await db
      .insert(labels)
      .values({ ...c.req.valid('json'), createdBy: 'user', createdByUserId: c.get('user').id })
      .onConflictDoNothing()
      .returning()
    if (!created) return c.json({ error: 'A label with that name already exists' }, 409)
    return c.json(created, 201)
  })

  app.patch('/:id', can('update', 'Label'), zValidator('json', labelBody.partial()), async (c) => {
    const id = c.req.param('id')
    const body = c.req.valid('json')
    const [current] = await db.select().from(labels).where(eq(labels.id, id))
    if (!current) return c.json({ error: 'Label not found' }, 404)
    const autoApply = body.autoApply ?? current.autoApply
    const description = body.description === undefined ? current.description : body.description
    if (autoApply && !description) return c.json({ error: NEEDS_DESCRIPTION }, 400)

    const result = await db.transaction(async (tx) => {
      if (body.name && body.name !== current.name) {
        const [clash] = await tx.select({ id: labels.id }).from(labels).where(eq(labels.name, body.name))
        if (clash) return null
        await tx
          .update(conversations)
          .set({ labels: sql`array_replace(${conversations.labels}, ${current.name}, ${body.name})` })
          .where(sql`${current.name} = any(${conversations.labels})`)
      }
      const [updated] = await tx.update(labels).set(body).where(eq(labels.id, id)).returning()
      return updated
    })
    if (!result) return c.json({ error: 'A label with that name already exists' }, 409)
    return c.json(result)
  })

  app.delete('/:id', can('delete', 'Label'), async (c) => {
    const [deleted] = await db
      .delete(labels)
      .where(eq(labels.id, c.req.param('id')))
      .returning()
    if (!deleted) return c.json({ error: 'Label not found' }, 404)
    await db
      .update(conversations)
      .set({ labels: sql`array_remove(${conversations.labels}, ${deleted.name})` })
      .where(sql`${deleted.name} = any(${conversations.labels})`)
    return c.body(null, 204)
  })

  return app
}
