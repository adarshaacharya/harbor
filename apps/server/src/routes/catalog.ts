import { zValidator } from '@hono/zod-validator'
import {
  addWooWebhooks,
  assertPublicUrl,
  ConnectorProblem,
  exchangeGoogleCode,
  fetchSheetLink,
  googleAuthUrl,
  googlePickerConfig,
  googleReady,
  logCatalogEvent,
  previewGoogleSheet,
  previewSheetLink,
  previewWooStore,
  readSourceRows,
  removeWooWebhooks,
  revokeGoogle,
  type WooCredentials,
  type WooStore,
  wooBaseUrl,
  wooFetch,
} from '@omni/connectors'
import {
  and,
  catalogEvents,
  catalogSources,
  catalogSyncRuns,
  type Db,
  decryptSecret,
  desc,
  encryptSecret,
  eq,
  getWorkspace,
  sql,
} from '@omni/db'
import { publicUrl } from '@omni/env'
import {
  type CatalogActivity,
  type CatalogState,
  type CatalogSyncJob,
  type CatalogSyncRun,
  catalogSettingsBody,
  googleSheetId,
  MAX_SYNC_PRODUCTS,
  parseCsv,
  pickSheetBody,
  QUEUES,
  type RevealedKeys,
  readProductRows,
  revealKeysBody,
  sheetLinkBody,
  wooConnectBody,
} from '@omni/shared'
import type { Context } from 'hono'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { type AuthEnv, auth } from '../auth.ts'
import { can } from '../authorize.ts'
import { rateLimit } from '../rate-limit.ts'

type Source = typeof catalogSources.$inferSelect

const revealLimit = rateLimit({ windowMs: 10 * 60_000, max: 5 })

const keyHint = (key: string) => `${key.slice(0, 3)}…${key.slice(-4)}`
const wooCredentials = (row: Source) => JSON.parse(decryptSecret(row.credentialsEncrypted)) as WooCredentials

/**
 * Adds our webhooks to the store so changes arrive within seconds. Skipped when this app can't be reached from the
 * internet (local development), or the store won't take them: syncs every 15 minutes then still cover it.
 */
async function addInstantUpdates(store: WooStore, sourceId: string) {
  const deliveryUrl = `${publicUrl}/webhooks/store/woocommerce/${sourceId}`
  if (
    !(await assertPublicUrl(deliveryUrl).then(
      () => true,
      () => false,
    ))
  ) {
    return undefined
  }
  return addWooWebhooks(store, deliveryUrl).catch((err) => {
    console.warn('[woocommerce] webhooks not added:', err instanceof Error ? err.message : err)
    return undefined
  })
}

/** Signing in with Google must come back within this long. */
const STATE_TTL_MS = 10 * 60_000
const PAGE = `${publicUrl}/settings/connectors/sheet`

/** Owner-fixable problems as a 422 with their words; anything else is a real error. */
async function guarded<T>(c: Context<AuthEnv>, run: () => Promise<T>) {
  try {
    return await run()
  } catch (err) {
    if (err instanceof ConnectorProblem) return c.json({ error: err.message }, 422)
    throw err
  }
}

/**
 * The shop's Products connector: Google Sheets, two ways. A pasted link needs no setup and only reads. Connect with
 * Google (offline access to only the files the owner picks, when the install has a Google app) also writes stock and
 * orders back. Either way the worker syncs now and every 15 minutes. Owners and admins only.
 */
export function catalogRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  const toItem = async (row: Source) => {
    const { rows } = await db.execute<{ products: number; syncing: boolean }>(sql`select
      (select count(*)::int from products where source_id = ${row.id} and active) as products,
      exists (select 1 from catalog_sync_runs where source_id = ${row.id} and status = 'running'
        and started_at > now() - interval '15 minutes') as syncing`)
    return {
      id: row.id,
      kind: row.kind,
      account: row.account,
      spreadsheetId: row.externalId,
      title: row.title,
      tab: row.tab,
      editUrl:
        row.kind === 'woocommerce' && row.externalId
          ? `${row.externalId}/wp-admin/edit.php?post_type=product`
          : row.externalId && row.externalId !== 'link'
            ? `https://docs.google.com/spreadsheets/d/${row.externalId}/edit`
            : null,
      writeOrders: row.writeOrders,
      instantUpdates: row.kind === 'woocommerce' && Boolean(wooCredentials(row).webhooks),
      keyHint: row.kind === 'woocommerce' ? keyHint(wooCredentials(row).key) : null,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastError: row.lastError,
      products: rows[0]?.products ?? 0,
      syncing: rows[0]?.syncing ?? false,
    }
  }
  const current = async () => (await db.select().from(catalogSources).limit(1))[0]
  // Before a source is replaced or removed: give Google's access back, or take our webhooks out of the store.
  const release = async (row: Source) => {
    if (row.kind === 'google_sheets') await revokeGoogle(row)
    const creds = row.kind === 'woocommerce' ? wooCredentials(row) : null
    if (creds?.webhooks) await removeWooWebhooks(creds, creds.webhooks.ids)
  }
  const state = async (): Promise<CatalogState> => {
    const row = await current()
    return { googleReady: googleReady(), source: row ? await toItem(row) : null }
  }
  const queue = (sourceId: string) =>
    boss.send(QUEUES.catalogSync, { sourceId, trigger: 'manual' } satisfies CatalogSyncJob, {
      singletonKey: sourceId,
      retryLimit: 0,
    })

  app.get('/', can('read', 'Workspace'), async (c) => c.json(await state()))

  app.post('/woo/preview', can('update', 'Workspace'), zValidator('json', wooConnectBody), async (c) =>
    guarded(c, async () => c.json(await previewWooStore(c.req.valid('json'), (await getWorkspace(db)).currency))),
  )

  // Connects a WooCommerce store (replacing any sheet), then syncs. The keys are stored encrypted.
  app.put('/woo', can('update', 'Workspace'), zValidator('json', wooConnectBody), async (c) => {
    const body = c.req.valid('json')
    return guarded(c, async () => {
      const base = wooBaseUrl(body.url)
      const store = { url: base, key: body.key, secret: body.secret }
      await wooFetch(store, 'products?per_page=1')
      const values = {
        kind: 'woocommerce' as const,
        credentialsEncrypted: encryptSecret(JSON.stringify(store)),
        account: null,
        externalId: base,
        title: new URL(base).hostname,
        tab: null,
        lastError: null,
      }
      const existing = await current()
      if (existing) await release(existing)
      const [row] = existing
        ? await db.update(catalogSources).set(values).where(eq(catalogSources.id, existing.id)).returning()
        : await db.insert(catalogSources).values(values).returning()
      if (!row) return c.json({ error: 'Could not save' }, 500)
      const webhooks = await addInstantUpdates(store, row.id)
      if (webhooks) {
        await db
          .update(catalogSources)
          .set({ credentialsEncrypted: encryptSecret(JSON.stringify({ ...store, webhooks } satisfies WooCredentials)) })
          .where(eq(catalogSources.id, row.id))
      }
      await logCatalogEvent(db, {
        sourceId: row.id,
        kind: 'connection',
        title: existing?.kind === 'woocommerce' ? 'Keys changed' : 'Store connected',
        detail: webhooks
          ? `${values.title} · changes arrive within seconds`
          : `${values.title} · changes arrive every 15 minutes`,
      })
      await queue(row.id)
      return c.json(await state())
    })
  })

  // The store's saved keys, shown once the owner types their password again (like GitHub's sudo mode). Never part
  // of the page; not cached; tried at most 5 times in 10 minutes; each look is written to Activity.
  app.post('/reveal', can('update', 'Workspace'), zValidator('json', revealKeysBody), async (c) => {
    const user = c.get('user')
    if (!revealLimit(user.id)) return c.json({ error: 'Too many tries. Wait a few minutes.' }, 429)
    const row = await current()
    if (row?.kind !== 'woocommerce') return c.json({ error: 'No store connected' }, 404)
    const checked = await auth.api
      .verifyPassword({ body: { password: c.req.valid('json').password }, headers: c.req.raw.headers })
      .then(
        () => true,
        () => false,
      )
    if (!checked) return c.json({ error: 'Wrong password' }, 403)
    const creds = wooCredentials(row)
    await logCatalogEvent(db, { sourceId: row.id, kind: 'connection', title: 'Keys viewed', detail: `By ${user.name}` })
    c.header('Cache-Control', 'no-store')
    return c.json({ key: creds.key, secret: creds.secret } satisfies RevealedKeys)
  })

  // The source's activity feed: newest first, optionally one kind.
  app.get('/activity', can('read', 'Workspace'), async (c) => {
    const row = await current()
    if (!row) return c.json({ events: [], orders: 0, currency: null } satisfies CatalogActivity)
    const kind = c.req.query('kind')
    const kinds = ['sync', 'product', 'order', 'connection'] as const
    const filter =
      kind === 'problems'
        ? eq(catalogEvents.level, 'error')
        : kinds.find((k) => k === kind)
          ? eq(catalogEvents.kind, kind as (typeof kinds)[number])
          : undefined
    const events = await db
      .select()
      .from(catalogEvents)
      .where(and(eq(catalogEvents.sourceId, row.id), filter))
      .orderBy(desc(catalogEvents.createdAt))
      .limit(100)
    const { rows } = await db.execute<{ orders: number; currency: string | null }>(sql`select
      (select count(distinct order_id)::int from catalog_events where source_id = ${row.id} and order_id is not null) as orders,
      (select currency from products where source_id = ${row.id} and active limit 1) as currency`)
    return c.json({
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        level: e.level,
        title: e.title,
        detail: e.detail,
        changes: e.changes,
        runId: e.runId,
        orderId: e.orderId,
        createdAt: e.createdAt.toISOString(),
      })),
      orders: rows[0]?.orders ?? 0,
      currency: rows[0]?.currency ?? null,
    } satisfies CatalogActivity)
  })

  app.post('/link/preview', can('update', 'Workspace'), zValidator('json', sheetLinkBody), async (c) =>
    guarded(c, async () => c.json(await previewSheetLink(c.req.valid('json').url))),
  )

  // Uses a pasted link (replacing a Google connection, if any), then syncs.
  app.put('/link', can('update', 'Workspace'), zValidator('json', sheetLinkBody), async (c) => {
    const { url } = c.req.valid('json')
    return guarded(c, async () => {
      const read = readProductRows(parseCsv(await fetchSheetLink(url)), MAX_SYNC_PRODUCTS)
      if (read.products.length === 0) throw new ConnectorProblem(read.error ?? 'No products found in this sheet.')
      const values = {
        kind: 'sheet_link' as const,
        credentialsEncrypted: encryptSecret(url),
        // Shown on the page; the link itself stays encrypted.
        account: null,
        externalId: googleSheetId(url) ?? 'link',
        title: new URL(url).hostname === 'docs.google.com' ? 'Google Sheet' : new URL(url).hostname,
        tab: null,
        lastError: null,
      }
      const existing = await current()
      if (existing) await release(existing)
      const [row] = existing
        ? await db.update(catalogSources).set(values).where(eq(catalogSources.id, existing.id)).returning()
        : await db.insert(catalogSources).values(values).returning()
      if (!row) return c.json({ error: 'Could not save' }, 500)
      await queue(row.id)
      return c.json(await state())
    })
  })

  // Off to Google's sign-in. The state names this shop and teammate, encrypted, so the callback can trust it.
  app.get('/google/start', can('update', 'Workspace'), (c) => {
    if (!googleReady()) return c.redirect(`${PAGE}?error=${encodeURIComponent('Google isn’t set up on this install.')}`)
    const shop = c.get('shop')
    if (!shop) return c.json({ error: 'No shop' }, 400)
    const token = encryptSecret(JSON.stringify({ shop: shop.id, user: c.get('user').id, at: Date.now() }))
    return c.redirect(googleAuthUrl(token))
  })

  // Google sends the owner back here with a code (or an error, if they said no).
  app.get('/google/callback', can('update', 'Workspace'), async (c) => {
    const fail = (message: string) => c.redirect(`${PAGE}?error=${encodeURIComponent(message)}`)
    const code = c.req.query('code')
    if (!code) return fail('Google wasn’t connected.')
    try {
      const sent = JSON.parse(decryptSecret(c.req.query('state') ?? '')) as { shop: string; user: string; at: number }
      if (sent.shop !== c.get('shop')?.id || sent.user !== c.get('user').id || Date.now() - sent.at > STATE_TTL_MS) {
        return fail('That sign-in expired. Try again.')
      }
    } catch {
      return fail('That sign-in expired. Try again.')
    }
    try {
      const { refreshToken, email } = await exchangeGoogleCode(code)
      const existing = await current()
      if (existing) {
        await release(existing)
        // Switching from a pasted link keeps the sheet picked only if it's a Google one we can open; else pick again.
        await db
          .update(catalogSources)
          .set({
            kind: 'google_sheets',
            credentialsEncrypted: encryptSecret(refreshToken),
            account: email,
            lastError: null,
            ...(existing.kind === 'sheet_link' ? { externalId: null, title: null, tab: null } : {}),
          })
          .where(eq(catalogSources.id, existing.id))
      } else {
        await db.insert(catalogSources).values({ credentialsEncrypted: encryptSecret(refreshToken), account: email })
      }
      return c.redirect(PAGE)
    } catch (err) {
      if (err instanceof ConnectorProblem) return fail(err.message)
      console.error('[google] connect failed', err)
      return fail('Google couldn’t be connected. Try again.')
    }
  })

  // What the browser needs to open Google's picker.
  app.get('/google/picker', can('update', 'Workspace'), async (c) => {
    const row = await current()
    if (row?.kind !== 'google_sheets') return c.json({ error: 'Connect Google first' }, 404)
    return guarded(c, async () => c.json(await googlePickerConfig(row)))
  })

  app.post('/google/preview', can('update', 'Workspace'), zValidator('json', pickSheetBody), async (c) => {
    const row = await current()
    if (row?.kind !== 'google_sheets') return c.json({ error: 'Connect Google first' }, 404)
    return guarded(c, async () => c.json(await previewGoogleSheet(row, c.req.valid('json'))))
  })

  // Uses the picked sheet (and tab) for products, then syncs.
  app.put('/sheet', can('update', 'Workspace'), zValidator('json', pickSheetBody), async (c) => {
    const row = await current()
    if (row?.kind !== 'google_sheets') return c.json({ error: 'Connect Google first' }, 404)
    const pick = c.req.valid('json')
    return guarded(c, async () => {
      const read = await readSourceRows(row, pick)
      const [updated] = await db
        .update(catalogSources)
        .set({ externalId: pick.spreadsheetId, title: read.title, tab: read.tab, lastError: null })
        .where(eq(catalogSources.id, row.id))
        .returning()
      if (!updated) return c.json({ error: 'Connect Google first' }, 404)
      await queue(updated.id)
      return c.json(await state())
    })
  })

  app.patch('/', can('update', 'Workspace'), zValidator('json', catalogSettingsBody), async (c) => {
    const row = await current()
    if (!row) return c.json({ error: 'Connect Google first' }, 404)
    const body = c.req.valid('json')
    await db.update(catalogSources).set(body).where(eq(catalogSources.id, row.id))
    if (body.tab && body.tab !== row.tab) await queue(row.id)
    return c.json(await state())
  })

  app.post('/sync', can('update', 'Workspace'), async (c) => {
    const row = await current()
    if (!row?.externalId) return c.json({ error: 'Pick a sheet first' }, 404)
    await queue(row.id)
    const next = await state()
    return c.json({ ...next, source: next.source && { ...next.source, syncing: true } })
  })

  // Google's access is revoked; products stay and can be edited here again.
  app.delete('/', can('update', 'Workspace'), async (c) => {
    const row = await current()
    if (row) {
      await release(row)
      await db.delete(catalogSources).where(eq(catalogSources.id, row.id))
    }
    return c.body(null, 204)
  })

  app.get('/runs', can('read', 'Workspace'), async (c) => {
    const rows = await db.select().from(catalogSyncRuns).orderBy(desc(catalogSyncRuns.startedAt)).limit(20)
    return c.json(
      rows.map(
        (r): CatalogSyncRun => ({
          id: r.id,
          trigger: r.trigger,
          status: r.status,
          counts: r.counts,
          problems: r.problems,
          error: r.error,
          startedAt: r.startedAt.toISOString(),
          finishedAt: r.finishedAt?.toISOString() ?? null,
        }),
      ),
    )
  })

  return app
}
