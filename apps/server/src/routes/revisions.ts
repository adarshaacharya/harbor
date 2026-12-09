import { bringBack, undoChange } from '@harbor/ai'
import { type Db, listRevisions, shopChanges, shopItemId } from '@harbor/db'
import { REVISION_KINDS } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/**
 * Saved versions of how the shop runs (routines, skills, rules, settings…): an item's history, and Restore. History
 * shows settings like payment accounts, so it's for those who can change the shop.
 */
export function revisionRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  // The Changes page: everything changed in the shop, newest first, the AI's or people's only if asked.
  app.get(
    '/',
    can('update', 'Workspace'),
    zValidator('query', z.object({ actor: z.enum(['ai', 'owner']).optional(), before: z.iso.datetime().optional() })),
    async (c) => {
      const { actor, before } = c.req.valid('query')
      return c.json(await shopChanges(db, { actor, before: before ? new Date(before) : undefined }))
    },
  )

  app.post('/:id/undo', can('update', 'Workspace'), zValidator('param', z.object({ id: z.uuid() })), async (c) => {
    const result = await undoChange(c.req.valid('param').id)
    return result.ok ? c.json({ ok: true }) : c.json({ error: result.error }, 409)
  })

  app.get(
    '/:kind/:itemId',
    can('update', 'Workspace'),
    zValidator('param', z.object({ kind: z.enum(REVISION_KINDS), itemId: z.string().min(1).max(100) })),
    async (c) => {
      const { kind, itemId } = c.req.valid('param')
      // Shop-wide settings are one per shop: asked for as "shop", found by the shop the request is in.
      const id = kind === 'ai_settings' || kind === 'shop' ? shopItemId() : itemId
      return c.json(await listRevisions(db, kind, id))
    },
  )

  app.post('/:id/restore', can('update', 'Workspace'), zValidator('param', z.object({ id: z.uuid() })), async (c) => {
    const result = await bringBack(c.req.valid('param').id)
    return result.ok ? c.json(result) : c.json({ error: result.error }, 409)
  })

  return app
}
