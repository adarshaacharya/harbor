import {
  addShopifyWebhooks,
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
  previewShopifyStore,
  previewWooStore,
  readSourceRows,
  removeShopifyWebhooks,
  removeWooWebhooks,
  revokeGoogle,
  type ShopifyStore,
  shopifyDomain,
  shopifyShop,
  type WooCredentials,
  type WooStore,
  wooBaseUrl,
  wooFetch,
} from '@harbor/connectors'
import {
  and,
  catalogCurrencyMismatch,
  catalogEvents,
  catalogSources,
  catalogSyncRuns,
  type Db,
  decryptSecret,
  desc,
  encryptSecret,
  eq,
  getWorkspace,
  inArray,
  lt,
  sql,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { log } from '@harbor/log'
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
  readProductRows,
  type ShopifyConnectBody,
  sheetLinkBody,
  shopifyConnectBody,
  type WooConnectBody,
  wooConnectBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import type { Context } from 'hono'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Source = typeof catalogSources.$inferSelect

const SHEET_KINDS: Source['kind'][] = ['google_sheets', 'sheet_link']

/** Activity lines per page. */
const PAGE_SIZE = 50

const keyHint = (key: string) => `${key.slice(0, 3)}…${key.slice(-4)}`
const wooCredentials = (row: Source) => JSON.parse(decryptSecret(row.credentialsEncrypted)) as WooCredentials
const shopifyCredentials = (row: Source) => JSON.parse(decryptSecret(row.credentialsEncrypted)) as ShopifyStore

/**
 * Adds our webhooks to the store so changes arrive within seconds. Skipped when this app can't be reached from the
 * internet (local development), or the store won't take them: syncs every 15 minutes then still cover it.
 */
async function addInstantUpdates(row: Source) {
  const deliveryUrl = `${publicUrl}/webhooks/store/${row.kind}/${row.id}`
  if (
    !(await assertPublicUrl(deliveryUrl).then(
      () => true,
      () => false,
    ))
  ) {
    return undefined
  }
  const creds = JSON.parse(decryptSecret(row.credentialsEncrypted))
  const added =
    row.kind === 'woocommerce'
      ? addWooWebhooks(creds as WooStore, deliveryUrl)
      : row.kind === 'shopify'
        ? addShopifyWebhooks(creds as ShopifyStore, deliveryUrl)
        : Promise.resolve(undefined)
  const webhooks = await added.catch((err) => {
    log.warn(`[${row.kind}] webhooks not added:`, err instanceof Error ? err.message : err)
    return undefined
  })
  return webhooks ? { ...creds, webhooks } : undefined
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
        row.kind === 'shopify' && row.externalId
          ? `https://${row.externalId}/admin/products`
          : row.kind === 'woocommerce' && row.externalId
            ? `${row.externalId}/wp-admin/edit.php?post_type=product`
            : row.externalId && row.externalId !== 'link'
              ? `https://docs.google.com/spreadsheets/d/${row.externalId}/edit`
              : null,
      writeOrders: row.writeOrders,
      instantUpdates:
        (row.kind === 'woocommerce' || row.kind === 'shopify') &&
        Boolean((JSON.parse(decryptSecret(row.credentialsEncrypted)) as { webhooks?: unknown }).webhooks),
      keyHint:
        row.kind === 'woocommerce'
          ? keyHint(wooCredentials(row).key)
          : row.kind === 'shopify'
            ? keyHint(shopifyCredentials(row).token ?? shopifyCredentials(row).clientId ?? '')
            : null,
      inUse: row.enabled,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastError: row.lastError,
      products: rows[0]?.products ?? 0,
      syncing: rows[0]?.syncing ?? false,
    }
  }
  // The source in use. Others the shop connected before stay saved, switched off, so switching back takes one click.
  const current = async () =>
    (await db.select().from(catalogSources).where(eq(catalogSources.enabled, true)).limit(1))[0]
  // The shop's saved connection of this kind, in use or not. A pasted link and Google are both "the sheet".
  const rowOf = async (kind: Source['kind']) => {
    const kinds: Source['kind'][] = kind === 'google_sheets' || kind === 'sheet_link' ? SHEET_KINDS : [kind]
    return (await db.select().from(catalogSources).where(inArray(catalogSources.kind, kinds)).limit(1))[0]
  }
  // Takes our webhooks out of a store: before switching away from it or changing its keys.
  const unhook = async (row: Source) => {
    if (row.kind !== 'woocommerce' && row.kind !== 'shopify') return
    const creds = JSON.parse(decryptSecret(row.credentialsEncrypted)) as (WooCredentials | ShopifyStore) & {
      webhooks?: { ids: (string | number)[] }
    }
    if (!creds.webhooks) return
    if (row.kind === 'woocommerce') await removeWooWebhooks(creds as WooCredentials, creds.webhooks.ids as number[])
    else await removeShopifyWebhooks(creds as ShopifyStore, creds.webhooks.ids as string[])
    const { webhooks: _, ...rest } = creds
    await db
      .update(catalogSources)
      .set({ credentialsEncrypted: encryptSecret(JSON.stringify(rest)) })
      .where(eq(catalogSources.id, row.id))
  }
  // Before a source is removed for good (or replaced by another of its kind): also give Google's access back.
  const release = async (row: Source) => {
    if (row.kind === 'google_sheets') await revokeGoogle(row)
    await unhook(row)
  }
  /**
   * Puts `row` in use. The one in use before is switched off with its keys kept: our webhooks leave its store and
   * its products are hidden until it's used again (a sync then shows them again).
   */
  const switchTo = async (row: Source) => {
    const old = await current()
    if (old && old.id !== row.id) {
      await unhook(old)
      await db.update(catalogSources).set({ enabled: false }).where(eq(catalogSources.id, old.id))
      await db.execute(sql`update products set active = false,
        sync_state = coalesce(sync_state, '{"hash":"","imageUrls":[]}'::jsonb) || '{"removed":true}'::jsonb
        where source_id = ${old.id} and active`)
      await logCatalogEvent(db, {
        sourceId: old.id,
        kind: 'connection',
        title: 'Switched off',
        detail: 'Keys kept, so you can switch back',
      })
    }
    if (!row.enabled) await db.update(catalogSources).set({ enabled: true }).where(eq(catalogSources.id, row.id))
  }
  // Saves a connection (its kind's old keys are replaced) and puts it in use.
  const save = async (values: Omit<typeof catalogSources.$inferInsert, 'shopId'>) => {
    const existing = await rowOf(values.kind ?? 'google_sheets')
    if (existing) await (existing.kind === values.kind ? unhook(existing) : release(existing))
    const [row] = existing
      ? await db.update(catalogSources).set(values).where(eq(catalogSources.id, existing.id)).returning()
      : await db
          .insert(catalogSources)
          .values({ ...values, enabled: false })
          .returning()
    if (!row) throw new Error('Could not save the products source')
    await switchTo(row)
    return { row, existing }
  }
  const state = async (): Promise<CatalogState> => {
    const rows = await db.select().from(catalogSources)
    const row = rows.find((r) => r.enabled)
    return {
      googleReady: googleReady(),
      source: row ? await toItem(row) : null,
      saved: await Promise.all(rows.filter((r) => !r.enabled).map(toItem)),
      currencyMismatch: await catalogCurrencyMismatch(db, (await getWorkspace(db)).currency),
    }
  }
  const queue = (sourceId: string) =>
    boss.send(QUEUES.catalogSync, { sourceId, trigger: 'manual' } satisfies CatalogSyncJob, {
      singletonKey: sourceId,
      retryLimit: 0,
    })

  app.get('/', can('read', 'Workspace'), async (c) => c.json(await state()))

  // Keys left empty mean "keep the saved ones" (editing a connected store's address).
  const withSavedKeys = async (body: WooConnectBody) => {
    if (body.key && body.secret) return body
    const row = await current()
    const saved = row?.kind === 'woocommerce' ? wooCredentials(row) : null
    const key = body.key || saved?.key
    const secret = body.secret || saved?.secret
    if (!key || !secret) throw new ConnectorProblem('Paste the consumer key and secret.')
    return { ...body, key, secret }
  }

  app.post('/woo/preview', can('update', 'Workspace'), zValidator('json', wooConnectBody), async (c) =>
    guarded(c, async () =>
      c.json(await previewWooStore(await withSavedKeys(c.req.valid('json')), (await getWorkspace(db)).currency)),
    ),
  )

  // Connects a WooCommerce store (replacing any sheet), then syncs. The keys are stored encrypted.
  app.put('/woo', can('update', 'Workspace'), zValidator('json', wooConnectBody), async (c) => {
    return guarded(c, async () => {
      const body = await withSavedKeys(c.req.valid('json'))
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
      const { row, existing } = await save(values)
      const hooked = await addInstantUpdates(row)
      if (hooked) {
        await db
          .update(catalogSources)
          .set({ credentialsEncrypted: encryptSecret(JSON.stringify(hooked)) })
          .where(eq(catalogSources.id, row.id))
      }
      await logCatalogEvent(db, {
        sourceId: row.id,
        kind: 'connection',
        title: existing?.enabled ? 'Keys changed' : 'Store connected',
        detail: hooked
          ? `${values.title} · changes arrive within seconds`
          : `${values.title} · changes arrive every 15 minutes`,
      })
      await queue(row.id)
      return c.json(await state())
    })
  })

  // Shopify keys left empty mean "keep the saved ones". A token, or a client ID with its secret.
  const shopifyStore = async (body: ShopifyConnectBody): Promise<ShopifyStore> => {
    const domain = shopifyDomain(body.domain)
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) {
      throw new ConnectorProblem('Use the store’s myshopify.com address, like my-shop.myshopify.com.')
    }
    if (body.token) return { domain, token: body.token }
    const row = await current()
    const saved = row?.kind === 'shopify' ? shopifyCredentials(row) : null
    if (!body.clientId && !body.clientSecret && saved) {
      const { webhooks: _, ...keys } = saved
      return { ...keys, domain }
    }
    const clientId = body.clientId || saved?.clientId
    const clientSecret = body.clientSecret || saved?.clientSecret
    if (!clientId || !clientSecret) throw new ConnectorProblem('Paste the app’s client ID and secret.')
    return { domain, clientId, clientSecret }
  }

  app.post('/shopify/preview', can('update', 'Workspace'), zValidator('json', shopifyConnectBody), async (c) =>
    guarded(c, async () =>
      c.json(await previewShopifyStore(await shopifyStore(c.req.valid('json')), (await getWorkspace(db)).currency)),
    ),
  )

  // Connects a Shopify store (replacing any sheet or other store), then syncs. The keys are stored encrypted.
  app.put('/shopify', can('update', 'Workspace'), zValidator('json', shopifyConnectBody), async (c) =>
    guarded(c, async () => {
      const store = await shopifyStore(c.req.valid('json'))
      const shop = await shopifyShop(store)
      const values = {
        kind: 'shopify' as const,
        credentialsEncrypted: encryptSecret(JSON.stringify(store)),
        account: null,
        externalId: store.domain,
        title: shop.name,
        tab: null,
        lastError: null,
      }
      const { row, existing } = await save(values)
      const hooked = await addInstantUpdates(row)
      if (hooked) {
        await db
          .update(catalogSources)
          .set({ credentialsEncrypted: encryptSecret(JSON.stringify(hooked)) })
          .where(eq(catalogSources.id, row.id))
      }
      await logCatalogEvent(db, {
        sourceId: row.id,
        kind: 'connection',
        title: existing?.enabled ? 'Keys changed' : 'Store connected',
        detail: `${shop.name} · changes arrive ${hooked ? 'within seconds' : 'every 15 minutes'}`,
      })
      await queue(row.id)
      return c.json(await state())
    }),
  )

  // The source's activity feed: newest first, optionally one kind.
  app.get('/activity', can('read', 'Workspace'), async (c) => {
    const row = await current()
    if (!row) return c.json({ events: [], more: false, orders: 0, currency: null } satisfies CatalogActivity)
    const kind = c.req.query('kind')
    const before = c.req.query('before')
    const beforeAt = before && !Number.isNaN(Date.parse(before)) ? new Date(before) : null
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
      .where(
        and(eq(catalogEvents.sourceId, row.id), filter, beforeAt ? lt(catalogEvents.createdAt, beforeAt) : undefined),
      )
      .orderBy(desc(catalogEvents.createdAt))
      .limit(PAGE_SIZE + 1)
    const { rows } = await db.execute<{ orders: number; currency: string | null }>(sql`select
      (select count(distinct order_id)::int from catalog_events where source_id = ${row.id} and order_id is not null) as orders,
      (select currency from products where source_id = ${row.id} and active limit 1) as currency`)
    const more = events.length > PAGE_SIZE
    return c.json({
      more,
      events: events.slice(0, PAGE_SIZE).map((e) => ({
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
      const { row } = await save(values)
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
      // Saved switched off until a sheet is picked, so a store in use keeps selling meanwhile.
      const existing = await rowOf('google_sheets')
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
        await db
          .insert(catalogSources)
          .values({ credentialsEncrypted: encryptSecret(refreshToken), account: email, enabled: false })
      }
      return c.redirect(PAGE)
    } catch (err) {
      if (err instanceof ConnectorProblem) return fail(err.message)
      log.error('[google] connect failed', err)
      return fail('Google couldn’t be connected. Try again.')
    }
  })

  // What the browser needs to open Google's picker.
  app.get('/google/picker', can('update', 'Workspace'), async (c) => {
    const row = await rowOf('google_sheets')
    if (row?.kind !== 'google_sheets') return c.json({ error: 'Connect Google first' }, 404)
    return guarded(c, async () => c.json(await googlePickerConfig(row)))
  })

  app.post('/google/preview', can('update', 'Workspace'), zValidator('json', pickSheetBody), async (c) => {
    const row = await rowOf('google_sheets')
    if (row?.kind !== 'google_sheets') return c.json({ error: 'Connect Google first' }, 404)
    return guarded(c, async () => c.json(await previewGoogleSheet(row, c.req.valid('json'))))
  })

  // Uses the picked sheet (and tab) for products, then syncs.
  app.put('/sheet', can('update', 'Workspace'), zValidator('json', pickSheetBody), async (c) => {
    const row = await rowOf('google_sheets')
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
      await switchTo(updated)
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

  // Uses a saved source again: the one in use is switched off (kept), and this one syncs now.
  app.post('/switch/:id', can('update', 'Workspace'), async (c) =>
    guarded(c, async () => {
      const [row] = await db
        .select()
        .from(catalogSources)
        .where(eq(catalogSources.id, c.req.param('id')))
      if (!row) return c.json({ error: 'Not found' }, 404)
      await switchTo(row)
      const hooked = await addInstantUpdates(row)
      if (hooked) {
        await db
          .update(catalogSources)
          .set({ credentialsEncrypted: encryptSecret(JSON.stringify(hooked)) })
          .where(eq(catalogSources.id, row.id))
      }
      await logCatalogEvent(db, { sourceId: row.id, kind: 'connection', title: 'Switched back on', detail: row.title })
      await queue(row.id)
      return c.json(await state())
    }),
  )

  // Removed for good, with its keys (Google's access is revoked); its products stay and can be edited here again.
  // Without ?id, the source in use.
  app.delete('/', can('update', 'Workspace'), async (c) => {
    const id = c.req.query('id')
    const [row] = id ? await db.select().from(catalogSources).where(eq(catalogSources.id, id)) : [await current()]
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
