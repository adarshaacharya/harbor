import { cannedResponses, type Db, eq, users } from '@harbor/db'
import { type CannedResponseItem, cannedResponseBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can, forbidden } from '../authorize.ts'

/** Saved replies. Everyone can use them; agents edit only their own, admins edit all. */
export function cannedRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  const list = async () => {
    const rows = await db
      .select({ item: cannedResponses, creatorName: users.name })
      .from(cannedResponses)
      .leftJoin(users, eq(users.id, cannedResponses.createdByUserId))
      .orderBy(cannedResponses.shortcut)
    return rows.map(
      ({ item, creatorName }): CannedResponseItem => ({
        id: item.id,
        shortcut: item.shortcut,
        content: item.content,
        createdBy: item.createdByUserId ? { id: item.createdByUserId, name: creatorName ?? '' } : null,
        updatedAt: item.updatedAt.toISOString(),
      }),
    )
  }

  /** Loads a saved reply and checks the signed-in teammate may change it. */
  const owned = async (id: string, action: 'update' | 'delete', ability: AuthEnv['Variables']['ability']) => {
    const [row] = await db.select().from(cannedResponses).where(eq(cannedResponses.id, id))
    if (!row) return { status: 404 as const }
    if (!ability.can(action, { __type: 'CannedResponse', createdByUserId: row.createdByUserId })) {
      return { status: 403 as const }
    }
    return { row }
  }

  app.get('/', can('read', 'CannedResponse'), async (c) => c.json(await list()))

  app.post('/', can('create', 'CannedResponse'), zValidator('json', cannedResponseBody), async (c) => {
    const [created] = await db
      .insert(cannedResponses)
      .values({ ...c.req.valid('json'), createdByUserId: c.get('user').id })
      .onConflictDoNothing()
      .returning({ id: cannedResponses.id })
    if (!created) return c.json({ error: 'That shortcut is already taken' }, 409)
    return c.json(created, 201)
  })

  app.patch('/:id', zValidator('json', cannedResponseBody.partial()), async (c) => {
    const check = await owned(c.req.param('id'), 'update', c.get('ability'))
    if (check.status === 404) return c.json({ error: 'Saved reply not found' }, 404)
    if (check.status === 403) return forbidden(c)
    const body = c.req.valid('json')
    if (body.shortcut && body.shortcut !== check.row?.shortcut) {
      const [clash] = await db
        .select({ id: cannedResponses.id })
        .from(cannedResponses)
        .where(eq(cannedResponses.shortcut, body.shortcut))
      if (clash) return c.json({ error: 'That shortcut is already taken' }, 409)
    }
    await db
      .update(cannedResponses)
      .set(body)
      .where(eq(cannedResponses.id, c.req.param('id')))
    return c.json({ id: c.req.param('id') })
  })

  app.delete('/:id', async (c) => {
    const check = await owned(c.req.param('id'), 'delete', c.get('ability'))
    if (check.status === 404) return c.json({ error: 'Saved reply not found' }, 404)
    if (check.status === 403) return forbidden(c)
    await db.delete(cannedResponses).where(eq(cannedResponses.id, c.req.param('id')))
    return c.body(null, 204)
  })

  return app
}
