import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { serve, upgradeWebSocket } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { recoverAssistantRuns } from '@omni/ai'
import { createMetaMessagingAdapter, createWhatsAppAdapter } from '@omni/channels'
import { asActor, type Db, inShop, listShops, sql } from '@omni/db'
import { emailConfigured, env, publicUrl, storageConfigured } from '@omni/env'
import { log } from '@omni/log'
import { defineAbilityFor } from '@omni/shared/ability'
import { openUpload, uploadDir } from '@omni/storage'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { logger } from 'hono/logger'
import type { PgBoss } from 'pg-boss'
import { WebSocketServer } from 'ws'
import { type AuthEnv, auth, needsSetup } from './auth.ts'
import { emailNotificationLater } from './email-alerts.ts'
import { isSetupCode, ownerClaim, setupLink } from './owner-claim.ts'
import { pushNotification } from './push.ts'
import { createRealtimeHub } from './realtime.ts'
import { abilityRoutes } from './routes/abilities.ts'
import { agentRoutes } from './routes/agents.ts'
import { aiRoutes } from './routes/ai.ts'
import { aiDayRoutes } from './routes/ai-day.ts'
import { aiToolRoutes } from './routes/ai-tools.ts'
import { apiRoutes } from './routes/api.ts'
import { approvalRoutes } from './routes/approvals.ts'
import { artifactRoutes } from './routes/artifacts.ts'
import { bookingRoutes } from './routes/bookings.ts'
import { broadcastRoutes } from './routes/broadcasts.ts'
import { cannedRoutes } from './routes/canned.ts'
import { catalogRoutes } from './routes/catalog.ts'
import { changeRoutes } from './routes/changes.ts'
import { chatLinkRoutes } from './routes/chat-links.ts'
import { commentRoutes } from './routes/comments.ts'
import { connectorRoutes } from './routes/connectors.ts'
import { contactRoutes } from './routes/contacts.ts'
import { courierRoutes } from './routes/couriers.ts'
import { customerFieldRoutes } from './routes/customer-fields.ts'
import { discountRoutes } from './routes/discounts.ts'
import { discoveryRoutes } from './routes/discovery.ts'
import { goalRoutes } from './routes/goals.ts'
import { inboxRoutes } from './routes/inboxes.ts'
import { invoiceRoutes } from './routes/invoice.ts'
import { knowledgeRoutes } from './routes/knowledge.ts'
import { labelRoutes } from './routes/labels.ts'
import { learningRoutes } from './routes/learning.ts'
import { libraryRoutes } from './routes/library.ts'
import { linkRoutes } from './routes/links.ts'
import { apiTokenRoutes, mcpEndpoint } from './routes/mcp.ts'
import { meRoutes } from './routes/me.ts'
import { moneyRoutes } from './routes/money.ts'
import { notificationRoutes } from './routes/notifications.ts'
import { onboardingRoutes } from './routes/onboarding.ts'
import { orderRoutes } from './routes/orders.ts'
import { outgoingWebhookRoutes } from './routes/outgoing-webhooks.ts'
import { payRoutes } from './routes/pay.ts'
import { paymentRoutes } from './routes/payments.ts'
import { playbookRoutes } from './routes/playbooks.ts'
import { postRoutes } from './routes/posts.ts'
import { productRoutes } from './routes/products.ts'
import { purchaseOrderRoutes } from './routes/purchase-orders.ts'
import { pushRoutes } from './routes/push.ts'
import { qualityRoutes } from './routes/quality.ts'
import { questionRoutes } from './routes/questions.ts'
import { reportRoutes } from './routes/reports.ts'
import { returnRoutes } from './routes/returns.ts'
import { revisionRoutes } from './routes/revisions.ts'
import { routineRoutes } from './routes/routines.ts'
import { salePageRoutes } from './routes/sale-pages.ts'
import { secretRoutes } from './routes/secrets.ts'
import { securityRoutes } from './routes/security.ts'
import { robotsTxt, shopPageRoutes } from './routes/shop-page.ts'
import { shopRoutes } from './routes/shops.ts'
import { statementRoutes } from './routes/statement.ts'
import { storeWebhookRoutes } from './routes/store-webhooks.ts'
import { supplierRoutes } from './routes/suppliers.ts'
import { systemRoutes } from './routes/system.ts'
import { targetRoutes } from './routes/targets.ts'
import { teamRoutes } from './routes/team.ts'
import { telegramRoutes } from './routes/telegram.ts'
import { templateRoutes } from './routes/templates.ts'
import { todayRoutes } from './routes/today.ts'
import { toolRoutes } from './routes/tools.ts'
import { trendsRoutes } from './routes/trends.ts'
import { uploadRoutes } from './routes/uploads.ts'
import { webhookRoutes } from './routes/webhooks.ts'
import { widgetRoutes } from './routes/widget.ts'
import { workspaceRoutes } from './routes/workspace.ts'
import { telegramNotification } from './telegram-alerts.ts'
import { wordpressPlugin } from './wordpress-plugin.ts'

/**
 * Starts the web app: the API, webhooks, live updates and the built pages. The caller opens the database (with
 * its migrations applied) and the job queue, so the same process can also run the worker (apps/standalone).
 */
export async function startServer({ db, boss }: { db: Db; boss: PgBoss }) {
  const whatsapp = createWhatsAppAdapter({ appSecret: env.META_APP_SECRET })

  // New bell items also go to each teammate's devices (push) and their linked Telegram.
  const realtime = createRealtimeHub(env.DATABASE_URL, (event) => {
    if (event.type === 'change' && event.table === 'notifications' && event.op === 'insert') {
      pushNotification(db, event.id).catch((err) => log.error('[push]', err))
      telegramNotification(db, event.id).catch((err) => log.error('[telegram]', err.message))
      emailNotificationLater(db, event.id)
    }
  })
  await realtime.start()

  const app = new Hono()
  // Each request and its response time, through the app's logger (without Hono's colour codes: the logger formats).
  app.use(logger((line) => log.info(stripVTControlCharacters(line))))
  app.get('/health', (c) => c.json({ ok: true }))
  // Ready to serve: the database answers (migrations ran before this server started listening). The worker is
  // reported but doesn't decide it, or a host would restart a healthy server because another service is down.
  app.get('/ready', async (c) => {
    try {
      const { rows } = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_stat_activity where application_name = 'omni-worker'`,
      )
      return c.json({ ok: true, worker: (rows[0]?.n ?? 0) > 0 })
    } catch {
      return c.json({ ok: false }, 503)
    }
  })
  // Product photos and chat files. Public, so the widget and customers' chat apps can load them;
  // names are random and unguessable.
  app.use(
    '/uploads/*',
    async (c, next) => {
      await next()
      if (!c.res.ok) return
      c.header('Cache-Control', 'public, max-age=31536000, immutable')
      c.header('X-Content-Type-Options', 'nosniff')
      // Unknown file types download instead of opening in the browser.
      if (c.req.path.endsWith('.bin')) c.header('Content-Disposition', 'attachment')
    },
    storageConfigured
      ? async (c) => {
          // Streamed from the bucket, which stays private; only names we handed out can be asked for.
          const file = await openUpload(c.req.path.slice('/uploads/'.length)).catch(() => null)
          if (!file) return c.notFound()
          c.header('Content-Type', file.mimeType)
          if (file.size) c.header('Content-Length', file.size)
          return c.body(file.body)
        }
      : serveStatic({ root: uploadDir(), rewriteRequestPath: (path) => path.replace(/^\/uploads/, '') }),
  )
  app.route('/webhooks/store', storeWebhookRoutes({ db, boss }))
  app.route(
    '/webhooks',
    webhookRoutes({
      db,
      boss,
      // Only signatures are checked here; the worker holds the tokens that send.
      adapters: {
        whatsapp,
        messenger: createMetaMessagingAdapter('messenger', { appSecret: env.META_APP_SECRET }),
        instagram: createMetaMessagingAdapter('instagram', { appSecret: env.META_APP_SECRET }),
      },
      verifyToken: env.META_VERIFY_TOKEN ?? '',
      allowUnsigned: env.NODE_ENV !== 'production' && !env.META_APP_SECRET,
    }),
  )

  // OAuth discovery for AI apps connecting to /mcp (RFC 9728 resource metadata, RFC 8414 server metadata).
  // Better Auth serves them; these root paths are where clients look.
  app.get('/.well-known/oauth-protected-resource/*', (c) => auth.handler(c.req.raw))
  app.get('/.well-known/oauth-protected-resource', (c) => auth.handler(c.req.raw))
  for (const doc of ['oauth-authorization-server', 'openid-configuration']) {
    app.get(`/.well-known/${doc}/api/auth`, (c) =>
      auth.handler(new Request(new URL(`/api/auth/.well-known/${doc}`, c.req.url), c.req.raw)),
    )
  }

  // Outside AI agents (Claude, ChatGPT, Hermes…) over MCP: personal tokens or OAuth sign-in.
  app.route('/mcp', mcpEndpoint({ db }))

  // Auth. Order matters: these public routes are registered before the session guard below.
  app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw))
  app.get('/api/setup', async (c) => {
    const fresh = await needsSetup()
    // How the owner account is claimed, only while there is none (owner-claim.ts).
    return c.json({ needsSetup: fresh, email: emailConfigured, ...(fresh && { claim: ownerClaim }) })
  })
  // The setup page checks the code from its link before showing the form; sign-up checks it again.
  app.post('/api/setup/code', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { code?: unknown }
    return c.json({ ok: (await needsSetup()) && isSetupCode(body.code) })
  })

  // Website chat widget: public API (visitor tokens, CORS) and the embeddable script.
  // Customer-facing payment pages: public, outside /api.
  app.route('/pay', payRoutes({ db, boss }))
  app.route('/invoice', invoiceRoutes({ db }))
  app.route('/statement', statementRoutes({ db }))
  // Short links sent to customers: count the open, then go on.
  app.route('/l', linkRoutes({ db }))
  // Shops' public pages, sitemaps and product feeds.
  app.route('/s', shopPageRoutes({ db }))
  app.route('/tools', toolRoutes())
  app.get('/robots.txt', (c) => c.text(robotsTxt))
  app.route('/api/widget', widgetRoutes({ db, boss, secret: env.BETTER_AUTH_SECRET }))
  const widgetFile = env.WIDGET_FILE ?? fileURLToPath(new URL('../../widget/dist/widget.js', import.meta.url))
  app.get('/widget.js', async (c) => {
    const script = await readFile(widgetFile, 'utf8').catch(() => null)
    if (!script) return c.text('// widget not built: run pnpm --filter @omni/widget build', 404)
    c.header('Content-Type', 'application/javascript; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=300')
    return c.body(script)
  })
  // The website chat as a WordPress plugin, with the key written in: uploaded and activated, no code to paste.
  app.get('/widget-wordpress.zip', (c) => {
    const key = (c.req.query('key') ?? '').replace(/[^\w-]/g, '')
    if (!key) return c.text('Missing key', 400)
    c.header('Content-Type', 'application/zip')
    c.header('Content-Disposition', 'attachment; filename="shop-chat.zip"')
    return c.body(wordpressPlugin(env.PUBLIC_URL.replace(/\/$/, ''), key))
  })
  // A blank page with the widget on it, for trying a widget before embedding it anywhere.
  app.get('/widget-demo', (c) => {
    const key = (c.req.query('key') ?? '').replace(/[^\w-]/g, '')
    return c.html(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Widget test page</title><style>body{font-family:system-ui,sans-serif;max-width:640px;margin:64px auto;padding:0 16px;color:#1c1917}</style></head>
  <body><h1>Widget test page</h1><p>This stands in for your website. Use the chat bubble in the corner to message your inbox.</p>
  <script src="/widget.js" data-key="${key}" async></script></body></html>`)
  })

  /**
   * Signed-in teammates only. Picks the shop the request works in (the X-Shop-Id header or ?shop= the
   * browser tab is on, else the session's last shop, else their first) and runs the rest of the request
   * inside it, so every query only sees that shop. Someone in no shop can only reach /api/shops.
   */
  const requireSession = createMiddleware<AuthEnv>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json({ error: 'Unauthorized' }, 401)
    const shops = await listShops(db, session.user.id)
    const wanted = c.req.header('x-shop-id') ?? c.req.query('shop') ?? session.session.activeOrganizationId
    const shop = shops.find((s) => s.id === wanted) ?? shops[0]
    const user = {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      role: shop?.role ?? 'agent',
    }
    c.set('user', user)
    c.set('shops', shops)
    c.set('sessionId', session.session.id)
    c.set('ability', defineAbilityFor(shop ? user : null))
    if (!shop) {
      if (c.req.path.startsWith('/api/shops')) return next()
      return c.json({ error: 'You are not in any shop yet', code: 'NO_SHOP' }, 403)
    }
    c.set('shop', shop)
    // What they change is saved as theirs; an AI change they approve here stays the AI's, with them as approver.
    await inShop(shop.id, () => asActor({ kind: 'owner', userId: user.id }, () => next()))
  })
  app.use('/api/*', requireSession)
  app.use('/ws', requireSession)

  app.route('/api/shops', shopRoutes({ db }))
  app.route('/api/team', teamRoutes({ db }))
  app.route('/api/me', meRoutes({ db }))
  app.route('/api/secrets', secretRoutes({ db }))
  app.route('/api/security', securityRoutes({ db }))
  app.route('/api/ai-day', aiDayRoutes({ db }))
  app.route('/api/today', todayRoutes({ db }))
  app.route('/api/bookings', bookingRoutes({ db }))
  app.route('/api/agents', agentRoutes({ db }))
  app.route('/api/abilities', abilityRoutes({ db }))
  app.route('/api/library', libraryRoutes())
  app.route('/api/discovery', discoveryRoutes({ db }))
  app.route('/api/artifacts', artifactRoutes({ db, boss }))
  app.route('/api/system', systemRoutes({ db }))
  app.route('/api/goals', goalRoutes({ db }))
  app.route('/api/questions', questionRoutes({ db, boss }))
  app.route('/api/learning', learningRoutes({ db }))
  app.route('/api/routines', routineRoutes({ db }))
  // Outgoing: where the shop sends its events. (Incoming channel webhooks live under /webhooks.)
  app.route('/api/webhooks', outgoingWebhookRoutes({ db, boss }))
  app.route('/api/approvals', approvalRoutes({ db, boss }))
  app.route('/api/returns', returnRoutes({ db, boss }))
  app.route('/api/agent-tokens', apiTokenRoutes({ db }))
  app.route('/api/telegram', telegramRoutes({ db }))
  app.route('/api', apiRoutes({ db, boss }))
  app.route('/api/products', productRoutes({ db }))
  app.route('/api/changes', changeRoutes({ db }))
  app.route('/api/revisions', revisionRoutes({ db }))
  app.route('/api/contacts', contactRoutes({ db }))
  app.route('/api/inboxes', inboxRoutes({ db }))
  app.route('/api/orders', orderRoutes({ db, boss }))
  app.route('/api/labels', labelRoutes({ db }))
  app.route('/api/customer-fields', customerFieldRoutes({ db }))
  app.route('/api/suppliers', supplierRoutes({ db }))
  app.route('/api/discounts', discountRoutes({ db }))
  app.route('/api/chat-links', chatLinkRoutes({ db }))
  app.route('/api/sale-pages', salePageRoutes({ db }))
  app.route('/api/targets', targetRoutes({ db }))
  app.route('/api/purchase-orders', purchaseOrderRoutes({ db }))
  app.route('/api/canned-responses', cannedRoutes({ db }))
  app.route('/api/workspace', workspaceRoutes({ db }))
  app.route('/api/onboarding', onboardingRoutes({ db }))
  app.route('/api/notifications', notificationRoutes({ db }))
  app.route('/api/broadcasts', broadcastRoutes({ db, boss }))
  app.route('/api/reports', reportRoutes({ db }))
  app.route('/api/money', moneyRoutes({ db }))
  app.route('/api/trends', trendsRoutes({ db }))
  app.route('/api/ai', aiRoutes({ db }))
  app.route('/api/ai-tools', aiToolRoutes({ db }))
  app.route('/api/connectors', connectorRoutes({ db }))
  app.route('/api/catalog-source', catalogRoutes({ db, boss }))
  app.route('/api/knowledge', knowledgeRoutes({ db }))
  app.route('/api/quality', qualityRoutes({ db }))
  app.route('/api/push', pushRoutes({ db }))
  app.route('/api/payments', paymentRoutes({ db }))
  app.route('/api/couriers', courierRoutes({ db }))
  app.route('/api/posts', postRoutes({ db }))
  app.route('/api/playbooks', playbookRoutes({ db }))
  app.route('/api/comments', commentRoutes({ db }))
  app.route('/api/templates', templateRoutes({ db }))
  app.route('/api/uploads', uploadRoutes())

  // Live inbox updates: browsers subscribe here and refetch what changed.
  app.get(
    '/ws',
    upgradeWebSocket((c) => ({
      onOpen: (_event, ws) =>
        realtime.add(ws, (c as unknown as { get: (key: 'shop') => AuthEnv['Variables']['shop'] }).get('shop')?.id),
      onClose: (_event, ws) => realtime.remove(ws),
    })),
  )

  // In production the built SPA is served from the same process; unknown paths fall back to index.html.
  if (env.WEB_DIST) {
    app.use('/*', serveStatic({ root: env.WEB_DIST }))
    app.get('*', serveStatic({ path: `${env.WEB_DIST}/index.html` }))
  }

  const server = serve(
    { fetch: app.fetch, port: env.PORT, websocket: { server: new WebSocketServer({ noServer: true }) } },
    (info) => {
      log.info(`server listening on http://localhost:${info.port}`)
      // Ask replies a restart cut short carry on; the chat shows them when opened.
      void recoverAssistantRuns(['app', 'mcp'])
        .then((done) => done.length && log.info(`[assistant] carried on ${done.length} cut-off replies`))
        .catch((err) => log.warn('[assistant] cut-off replies not carried on:', err.message))
      // A fresh install is claimed in the browser: say where.
      void needsSetup().then((fresh) => {
        if (!fresh) return
        if (ownerClaim === 'code')
          log.info(`No owner yet. Open your setup link to create the owner account: ${setupLink}`)
        else if (ownerClaim === 'email')
          log.info(`No owner yet. Open ${publicUrl}/onboarding and sign up with the email you gave when installing.`)
        else
          log.info(
            `No owner yet. Open ${env.WEB_DIST ? publicUrl : 'http://localhost:5173'}/onboarding to create the owner account.`,
          )
      })
    },
  )

  return {
    /** No new requests; replies already streaming carry on until the AI is stopped. */
    close: () => void server.close(),
    /** After the AI has stopped: ends live updates. */
    stop: () => realtime.stop(),
  }
}
