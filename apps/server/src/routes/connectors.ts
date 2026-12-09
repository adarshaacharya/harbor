import { ConnectorError, connectorToolKey, discoverConnector, maskUrl, modeOf, realUrl } from '@harbor/ai'
import { asc, connectorCalls, connectors, type Db, desc, encryptSecret, eq, getAgents, sql } from '@harbor/db'
import { type ConnectorCall, type ConnectorItem, connectorBody, connectorSettingsBody } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Row = typeof connectors.$inferSelect
type Stats = { connector_id: string; calls7d: number; failed7d: number; last_at: string | null }
type Definition = { title?: string; description?: string; annotations?: { title?: string; readOnlyHint?: boolean } }

const toItem = (row: Row, s?: Stats): ConnectorItem => ({
  id: row.id,
  name: row.name,
  url: row.url,
  auth: row.auth,
  authHeader: row.authHeader,
  hasSecret: Boolean(row.secretEncrypted),
  enabled: row.enabled,
  offUntil: row.offUntil && row.offUntil > new Date() ? row.offUntil.toISOString() : null,
  agents: row.agents,
  tools: Object.entries(row.definitions as Record<string, Definition>).map(([name, d]) => ({
    name,
    title: d.title ?? d.annotations?.title ?? null,
    description: (d.description ?? '').slice(0, 500),
    mode: modeOf(row, name),
    readOnly: Boolean(d.annotations?.readOnlyHint),
    alwaysAsks: Boolean(row.moneyTools?.includes(name)),
    key: connectorToolKey(row.name, name),
  })),
  lastError: row.lastError,
  checkedAt: row.checkedAt?.toISOString() ?? null,
  stats: {
    calls7d: s?.calls7d ?? 0,
    failed7d: s?.failed7d ?? 0,
    lastAt: s?.last_at ? new Date(s.last_at).toISOString() : null,
  },
})

/**
 * The shop's connectors (MCP servers): connecting lists the server's tools once and saves them; each tool then
 * has a mode, and the connector says who may use it. Owners and admins only.
 */
export function connectorRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  const stats = async () => {
    const { rows } = await db.execute<Stats>(sql`select connector_id,
      (count(*) filter (where created_at > now() - interval '7 days'))::int as calls7d,
      (count(*) filter (where created_at > now() - interval '7 days' and not ok))::int as failed7d,
      max(created_at) as last_at from connector_calls group by connector_id`)
    return new Map(rows.map((s) => [s.connector_id, s]))
  }

  app.get('/', can('read', 'Workspace'), async (c) => {
    const [rows, byId] = await Promise.all([db.select().from(connectors).orderBy(asc(connectors.createdAt)), stats()])
    return c.json(rows.map((r) => toItem(r, byId.get(r.id))))
  })

  // Connects with the given address and key, lists the tools, and saves the connector with them.
  app.post('/', can('update', 'Workspace'), zValidator('json', connectorBody), async (c) => {
    const { secret, ...body } = c.req.valid('json')
    const secretEncrypted = secret && body.auth !== 'none' ? encryptSecret(secret) : null
    try {
      const found = await discoverConnector({ ...body, authHeader: body.authHeader ?? null, secretEncrypted })
      const [row] = await db
        .insert(connectors)
        .values({
          ...body,
          // Shown masked; the real address is kept encrypted, since some services put the key in it.
          url: maskUrl(body.url),
          urlEncrypted: encryptSecret(body.url),
          authHeader: body.authHeader ?? null,
          secretEncrypted,
          definitions: found.definitions as Record<string, unknown>,
          modes: found.modes,
          moneyTools: found.moneyTools,
          protocol: found.protocol,
          checkedAt: new Date(),
        })
        .returning()
      if (!row) return c.json({ error: 'Could not save' }, 500)
      return c.json(toItem(row), 201)
    } catch (err) {
      if (err instanceof ConnectorError) return c.json({ error: err.message }, 422)
      throw err
    }
  })

  // Changes the address or key: connects again and refreshes the tool list, keeping the modes already chosen.
  app.put('/:id', can('update', 'Workspace'), zValidator('json', connectorBody), async (c) => {
    const [current] = await db
      .select()
      .from(connectors)
      .where(eq(connectors.id, c.req.param('id')))
    if (!current) return c.json({ error: 'Connector not found' }, 404)
    const { secret, ...body } = c.req.valid('json')
    const secretEncrypted = body.auth === 'none' ? null : secret ? encryptSecret(secret) : current.secretEncrypted
    // The form shows the masked address; left as is, the saved real one is kept.
    const url = body.url === current.url ? realUrl(current) : body.url
    try {
      const found = await discoverConnector({
        ...body,
        url,
        authHeader: body.authHeader ?? null,
        secretEncrypted,
        modes: current.modes,
      })
      const [row] = await db
        .update(connectors)
        .set({
          ...body,
          url: maskUrl(url),
          urlEncrypted: encryptSecret(url),
          authHeader: body.authHeader ?? null,
          secretEncrypted,
          definitions: found.definitions as Record<string, unknown>,
          modes: found.modes,
          moneyTools: found.moneyTools,
          protocol: found.protocol,
          lastError: null,
          checkedAt: new Date(),
        })
        .where(eq(connectors.id, current.id))
        .returning()
      return row ? c.json(toItem(row, (await stats()).get(row.id))) : c.json({ error: 'Connector not found' }, 404)
    } catch (err) {
      if (err instanceof ConnectorError) return c.json({ error: err.message }, 422)
      throw err
    }
  })

  // Lists the tools again (the server may have added some); new ones start on "Ask me".
  app.post('/:id/refresh', can('update', 'Workspace'), async (c) => {
    const [current] = await db
      .select()
      .from(connectors)
      .where(eq(connectors.id, c.req.param('id')))
    if (!current) return c.json({ error: 'Connector not found' }, 404)
    try {
      const found = await discoverConnector({ ...current, url: realUrl(current) })
      const [row] = await db
        .update(connectors)
        .set({
          definitions: found.definitions as Record<string, unknown>,
          modes: found.modes,
          moneyTools: found.moneyTools,
          protocol: found.protocol,
          lastError: null,
          checkedAt: new Date(),
        })
        .where(eq(connectors.id, current.id))
        .returning()
      return row ? c.json(toItem(row, (await stats()).get(row.id))) : c.json({ error: 'Connector not found' }, 404)
    } catch (err) {
      if (!(err instanceof ConnectorError)) throw err
      await db
        .update(connectors)
        .set({ lastError: err.message, checkedAt: new Date() })
        .where(eq(connectors.id, current.id))
      return c.json({ error: err.message }, 422)
    }
  })

  // On/off, who may use it, and each tool's mode. Unknown tool names are ignored.
  app.patch('/:id', can('update', 'Workspace'), zValidator('json', connectorSettingsBody), async (c) => {
    const [current] = await db
      .select()
      .from(connectors)
      .where(eq(connectors.id, c.req.param('id')))
    if (!current) return c.json({ error: 'Connector not found' }, 404)
    const { modes, offUntil, ...rest } = c.req.valid('json')
    // Only agents that work for the team may use connectors; the sales agent talks to customers.
    if (rest.agents) {
      const team = new Set((await getAgents(db)).filter((a) => a.kind === 'owner').map((a) => a.key))
      if (rest.agents.some((a) => !team.has(a))) return c.json({ error: 'Pick agents that work for you' }, 400)
    }
    const known = Object.keys(current.definitions)
    if (modes && Object.entries(modes).some(([name, mode]) => mode === 'auto' && current.moneyTools?.includes(name)))
      return c.json({ error: 'Money always asks you' }, 400)
    const [row] = await db
      .update(connectors)
      .set({
        ...rest,
        // Turning it on by hand ends a pause.
        ...(offUntil !== undefined ? { offUntil: offUntil ? new Date(offUntil) : null } : {}),
        ...(rest.enabled ? { offUntil: null } : {}),
        ...(modes
          ? {
              modes: {
                ...current.modes,
                ...Object.fromEntries(Object.entries(modes).filter(([name]) => known.includes(name))),
              },
            }
          : {}),
      })
      .where(eq(connectors.id, current.id))
      .returning()
    return row ? c.json(toItem(row, (await stats()).get(row.id))) : c.json({ error: 'Connector not found' }, 404)
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(connectors).where(eq(connectors.id, c.req.param('id')))
    return c.body(null, 204)
  })

  app.get('/:id/calls', can('read', 'Workspace'), async (c) => {
    const rows = await db
      .select()
      .from(connectorCalls)
      .where(eq(connectorCalls.connectorId, c.req.param('id')))
      .orderBy(desc(connectorCalls.createdAt))
      .limit(30)
    return c.json(
      rows.map(
        (r): ConnectorCall => ({
          id: r.id,
          tool: r.tool,
          ok: r.ok,
          durationMs: r.durationMs,
          error: r.error,
          createdAt: r.createdAt.toISOString(),
        }),
      ),
    )
  })

  return app
}
