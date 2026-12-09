import type { ShopSummary } from '@harbor/shared'
import type { Action, Subject } from '@harbor/shared/ability'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import type { AuthEnv } from './auth.ts'

/** Route guard: 403 unless the signed-in teammate may do `action` on `subject` (see @harbor/shared/ability). */
export const can = (action: Action, subject: Subject) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    if (!c.get('ability').can(action, subject)) return c.json({ error: 'You do not have permission to do that' }, 403)
    await next()
  })

export const forbidden = (c: Context) => c.json({ error: 'You do not have permission to do that' }, 403)

/** Another shop the person runs (owner or admin), to copy something into; undefined when it isn't one. */
export const editableShop = (shops: ShopSummary[], shopId: string, current: string | undefined) =>
  shops.find((s) => s.id === shopId && s.id !== current && (s.role === 'owner' || s.role === 'admin'))
