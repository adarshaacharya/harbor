import { serve, upgradeWebSocket } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createWhatsAppAdapter } from '@omni/channels'
import { getDb, migrateDb } from '@omni/db'
import { QUEUES } from '@omni/shared'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { logger } from 'hono/logger'
import { PgBoss } from 'pg-boss'
import { WebSocketServer } from 'ws'
import { auth, needsSetup } from './auth.ts'
import { createRealtimeHub } from './realtime.ts'
import { apiRoutes } from './routes/api.ts'
import { contactRoutes } from './routes/contacts.ts'
import { productRoutes } from './routes/products.ts'
import { webhookRoutes } from './routes/webhooks.ts'

const env = {
  databaseUrl: required('DATABASE_URL'),
  authSecret: required('BETTER_AUTH_SECRET'),
  port: Number(process.env.PORT ?? 3000),
  verifyToken: process.env.META_VERIFY_TOKEN ?? '',
  appSecret: process.env.META_APP_SECRET,
  webDist: process.env.WEB_DIST,
  production: process.env.NODE_ENV === 'production',
}

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

const db = getDb()
await migrateDb(db)

const boss = new PgBoss(env.databaseUrl)
boss.on('error', (err) => console.error('[pg-boss]', err))
await boss.start()
for (const queue of Object.values(QUEUES)) await boss.createQueue(queue)

const whatsapp = createWhatsAppAdapter({ appSecret: env.appSecret })

const realtime = createRealtimeHub(env.databaseUrl)
await realtime.start()

const app = new Hono()
app.use(logger())
app.get('/health', (c) => c.json({ ok: true }))
app.route(
  '/webhooks',
  webhookRoutes({
    db,
    boss,
    whatsapp,
    verifyToken: env.verifyToken,
    allowUnsigned: !env.production && !env.appSecret,
  }),
)

// Auth. Order matters: these public routes are registered before the session guard below.
app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw))
app.get('/api/setup', async (c) => c.json({ needsSetup: await needsSetup() }))

const requireSession = createMiddleware(async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return c.json({ error: 'Unauthorized' }, 401)
  await next()
})
app.use('/api/*', requireSession)
app.use('/ws', requireSession)

app.route('/api', apiRoutes({ db, boss }))
app.route('/api/products', productRoutes({ db }))
app.route('/api/contacts', contactRoutes({ db }))

// Live inbox updates: browsers subscribe here and refetch what changed.
app.get(
  '/ws',
  upgradeWebSocket(() => ({
    onOpen: (_event, ws) => realtime.add(ws),
    onClose: (_event, ws) => realtime.remove(ws),
  })),
)

// In production the built SPA is served from the same process; unknown paths fall back to index.html.
if (env.webDist) {
  app.use('/*', serveStatic({ root: env.webDist }))
  app.get('*', serveStatic({ path: `${env.webDist}/index.html` }))
}

const server = serve(
  { fetch: app.fetch, port: env.port, websocket: { server: new WebSocketServer({ noServer: true }) } },
  (info) => {
    console.info(`server listening on http://localhost:${info.port}`)
  },
)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    server.close()
    await realtime.stop()
    await boss.stop()
    process.exit(0)
  })
}
