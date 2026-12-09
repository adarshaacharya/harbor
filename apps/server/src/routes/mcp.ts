import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createMcpProtectedRequestHandler } from '@better-auth/mcp'
import { runAsMcpCaller, shopMcpServer } from '@harbor/ai'
import {
  and,
  apiTokens,
  asActor,
  type Db,
  desc,
  eq,
  inShop,
  isNull,
  listShops,
  oauthClients,
  oauthConsents,
  users,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { type ApiTokenItem, type ConnectedAppItem, createApiTokenBody } from '@harbor/shared'
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { rateLimit } from '../rate-limit.ts'

/** Verified OAuth access-token claims. */
type JWTPayload = Record<string, unknown>

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * The MCP endpoint for outside AI agents. A bearer token says which teammate and shop; the request then runs
 * inside that shop (row-level security) and as that teammate (their role limits every change).
 */
export function mcpEndpoint({ db }: { db: Db }) {
  const app = new Hono<{ Bindings: { incoming: IncomingMessage; outgoing: ServerResponse } }>()
  const limit = rateLimit({ windowMs: 60_000, max: 120 })

  // OAuth access tokens from apps that signed in (Claude, ChatGPT): checked against our own signing keys.
  // Without a token this answers 401 with the challenge that starts their sign-in.
  const verifyOAuth = (request: Request) => {
    let claims: JWTPayload | undefined
    const check = createMcpProtectedRequestHandler(
      { issuer: `${publicUrl}/api/auth`, audience: `${publicUrl}/mcp`, jwksUrl: `${publicUrl}/api/auth/jwks` },
      (_request, verified) => {
        claims = verified
        return new Response(null, { status: 204 })
      },
    )
    return check(request).then((response) => ({ response, claims }))
  }

  app.all('/', async (c) => {
    const header = c.req.header('authorization') ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const unauthorized = (message: string) =>
      c.json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }, 401)

    // Signed-in apps: the token names the teammate, the shop they picked and whether changes were allowed.
    if (!token.startsWith('harbor_')) {
      const { response, claims } = await verifyOAuth(
        new Request(c.req.url, { method: c.req.method, headers: c.req.raw.headers }),
      )
      if (!claims) return response
      const userId = String(claims.sub ?? '')
      const shopId = typeof claims.shop === 'string' ? claims.shop : ''
      const scopes = new Set(String(claims.scope ?? '').split(' '))
      const [person] = await db
        .select({ name: users.name, banned: users.banned })
        .from(users)
        .where(eq(users.id, userId))
      const shop = (await listShops(db, userId)).find((s) => s.id === shopId)
      if (!person || person.banned || !shop) return unauthorized('Connect again and pick a shop you are on the team of')
      // Disconnecting the app in Settings removes the consent, which cuts it off right away.
      const clientId = String(claims.azp ?? claims.client_id ?? '')
      const [consent] = await db
        .select({ id: oauthConsents.id })
        .from(oauthConsents)
        .where(
          and(
            eq(oauthConsents.clientId, clientId),
            eq(oauthConsents.userId, userId),
            eq(oauthConsents.referenceId, shop.id),
          ),
        )
      if (!consent) return unauthorized('This app was disconnected. Connect it again.')
      const caller = {
        userId,
        userName: person.name,
        role: shop.role,
        scope: scopes.has('shop:write') ? ('write' as const) : ('read' as const),
      }
      await inShop(shop.id, () =>
        runAsMcpCaller(caller, () =>
          // Changes come from the person's own AI app (Claude, ChatGPT), on their behalf.
          asActor({ kind: 'ai', agentKey: 'mcp', userId: caller.userId }, () =>
            shopMcpServer().startHTTP({
              url: new URL(c.req.url),
              httpPath: '/mcp',
              req: c.env.incoming,
              res: c.env.outgoing,
            }),
          ),
        ),
      )
      return RESPONSE_ALREADY_SENT
    }

    // Personal access tokens (Claude Code, Cursor, Hermes…).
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
    const caller = { userId: row.userId, userName: person.name, role: shop.role, scope: row.scope }
    await inShop(row.shopId, () =>
      runAsMcpCaller(caller, () =>
        asActor({ kind: 'ai', agentKey: 'mcp', userId: caller.userId }, () =>
          shopMcpServer().startHTTP({
            url: new URL(c.req.url),
            httpPath: '/mcp',
            req: c.env.incoming,
            res: c.env.outgoing,
          }),
        ),
      ),
    )
    return RESPONSE_ALREADY_SENT
  })

  return app
}

/** Tokens for outside agents, made in Settings → Claude & ChatGPT. Each acts as the teammate who made it. */
export function apiTokenRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  // The address to give AI apps, and whether they can reach it from the internet.
  app.get('/info', (c) => {
    const url = `${publicUrl}/mcp`
    const host = new URL(url).hostname
    return c.json({ url, public: url.startsWith('https://') && !/^(localhost|127\.|10\.|192\.168\.)/.test(host) })
  })

  // Apps (Claude, ChatGPT…) this teammate connected to the current shop.
  app.get('/apps', async (c) => {
    const rows = await db
      .select({
        id: oauthConsents.id,
        scopes: oauthConsents.scopes,
        createdAt: oauthConsents.createdAt,
        client: oauthClients,
      })
      .from(oauthConsents)
      .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
      .where(and(eq(oauthConsents.userId, c.get('user').id), eq(oauthConsents.referenceId, c.get('shop')?.id ?? '')))
      .orderBy(desc(oauthConsents.createdAt))
    return c.json(
      rows.map(
        (r): ConnectedAppItem => ({
          id: r.id,
          name: r.client.name ?? r.client.uri ?? 'An AI app',
          icon: r.client.icon,
          uri: r.client.uri,
          scope: r.scopes.includes('shop:write') ? 'write' : 'read',
          createdAt: (r.createdAt ?? new Date()).toISOString(),
        }),
      ),
    )
  })

  app.delete('/apps/:id', async (c) => {
    const [gone] = await db
      .delete(oauthConsents)
      .where(and(eq(oauthConsents.id, c.req.param('id')), eq(oauthConsents.userId, c.get('user').id)))
      .returning({ id: oauthConsents.id })
    return gone ? c.json({ ok: true }) : c.json({ error: 'App not found' }, 404)
  })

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
    const token = `harbor_${randomBytes(24).toString('base64url')}`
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
