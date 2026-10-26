import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import { zValidator } from '@hono/zod-validator'
import { runAsMcpCaller, shopMcpServer } from '@omni/ai'
import { and, apiTokens, type Db, desc, eq, inShop, isNull, listShops, users } from '@omni/db'
import { type ApiTokenItem, createApiTokenBody } from '@omni/shared'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import type { AuthEnv } from '../auth.ts'
import { rateLimit } from '../rate-limit.ts'

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * The MCP endpoint for outside AI agents. A bearer token says which teammate and shop; the request then runs
 * inside that shop (row-level security) and as that teammate (their role limits every change).
 */
export function mcpEndpoint({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<{ Bindings: { incoming: IncomingMessage; outgoing: ServerResponse } }>()
  const limit = rateLimit({ windowMs: 60_000, max: 120 })

  app.all('/', async (c) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const unauthorized = (message: string) =>
      c.json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }, 401, {
        'WWW-Authenticate': 'Bearer realm="shop"',
      })
    if (!token) return unauthorized('Add your token: Authorization: Bearer <token> (Settings → AI agents)')
    const [row] = await db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, hash(token)), isNull(apiTokens.revokedAt)))
    if (!row) return unauthorized('This token is not valid or was revoked')
    if (!limit(row.id))
      return c.json({ jsonrpc: '2.0', error: { code: -32002, message: 'Too many requests' }, id: null }, 429)
    const [person] = await db
      .select({ name: users.name, banned: users.banned })
      .from(users)
      .where(eq(users.id, row.userId))
    const shop = (await listShops(db, row.userId)).find((s) => s.id === row.shopId)
    if (!person || person.banned || !shop) return unauthorized('The token’s owner is no longer on that shop’s team')
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id))
    }
    const caller = { userId: row.userId, userName: person.name, role: shop.role, queue: boss, scope: row.scope }
    await inShop(row.shopId, () =>
      runAsMcpCaller(caller, () =>
        shopMcpServer().startHTTP({
          url: new URL(c.req.url),
          httpPath: '/mcp',
          req: c.env.incoming,
          res: c.env.outgoing,
        }),
      ),
    )
    return RESPONSE_ALREADY_SENT
  })

  return app
}

/** Tokens for outside agents, made in Settings → AI agents. Each acts as the teammate who made it. */
export function apiTokenRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const admin = c.get('ability').can('manage', 'Team')
    const rows = await db
      .select({ token: apiTokens, owner: users.name })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(and(isNull(apiTokens.revokedAt), admin ? undefined : eq(apiTokens.userId, c.get('user').id)))
      .orderBy(desc(apiTokens.createdAt))
    return c.json(
      rows.map(
        ({ token: t, owner }): ApiTokenItem => ({
          id: t.id,
          name: t.name,
          scope: t.scope,
          hint: t.hint,
          owner,
          mine: t.userId === c.get('user').id,
          lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
        }),
      ),
    )
  })

  // The token is returned once; only its hash is kept.
  app.post('/', zValidator('json', createApiTokenBody), async (c) => {
    const { name, scope } = c.req.valid('json')
    const token = `omni_${randomBytes(24).toString('base64url')}`
    await db
      .insert(apiTokens)
      .values({ userId: c.get('user').id, name, scope, tokenHash: hash(token), hint: token.slice(-4) })
    return c.json({ token }, 201)
  })

  app.delete('/:id', async (c) => {
    const admin = c.get('ability').can('manage', 'Team')
    const [revoked] = await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(apiTokens.id, c.req.param('id')),
          isNull(apiTokens.revokedAt),
          admin ? undefined : eq(apiTokens.userId, c.get('user').id),
        ),
      )
      .returning({ id: apiTokens.id })
    return revoked ? c.json({ ok: true }) : c.json({ error: 'Token not found' }, 404)
  })

  return app
}
