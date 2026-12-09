/**
 * Mastra Studio for development: `pnpm studio`, then open http://localhost:4100.
 *
 * Mastra's own API for our Mastra instance (agents, workflows, memory, datasets, experiments, scores, traces,
 * feedback), served through Mastra's Hono adapter on :4111 (Mastra's default), plus the Studio UI (`mastra studio`)
 * on :4100. A separate process, so the production server carries none of it. Never in production, and only from
 * this machine: Studio has full access to the agents and their data.
 *
 * Each request runs inside one shop (the dev shop, or the one an `X-Shop-Id` header names), since every tool works
 * inside a shop. Nothing is queued from here: a chat in Studio never sends a customer a message or starts a job.
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getMastra, setJobQueue } from '@harbor/ai'
import { and, contacts, conversations, eq, getDb, inboxes, inShop, sql } from '@harbor/db'
import { env } from '@harbor/env'
import { log } from '@harbor/log'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { MastraServer } from '@mastra/hono'
import { Hono } from 'hono'
import { cors } from 'hono/cors'

if (env.NODE_ENV === 'production') throw new Error('Studio is for development only')

const API_PORT = 4111
const UI_PORT = 4100
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

// Jobs (sending a reply, a broadcast, a follow-up) are dropped: Studio only looks and tries.
setJobQueue({ send: async () => null })

/** The dev database's shop with an AI model set up, else its first shop. */
async function devShop() {
  const { rows } = await getDb().execute<{ id: string }>(
    sql`select o.id from organizations o left join ai_settings s on s.shop_id = o.id
        order by (s.model is not null) desc, o.created_at limit 1`,
  )
  return rows[0]?.id
}

const TEST_CUSTOMER = 'Studio test customer'

/** The dev shop's chat for trying the sales agent in Studio: one test customer, made once, on its first inbox. */
async function testChat(shopId: string) {
  return inShop(shopId, async () => {
    const db = getDb()
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) return null
    const [found] = await db.select({ id: contacts.id }).from(contacts).where(eq(contacts.name, TEST_CUSTOMER)).limit(1)
    const contact =
      found ?? (await db.insert(contacts).values({ name: TEST_CUSTOMER }).returning({ id: contacts.id }))[0]
    if (!contact) return null
    const [chat] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.contactId, contact.id), eq(conversations.inboxId, inbox.id)))
      .limit(1)
    const conversation =
      chat ??
      (
        await db
          .insert(conversations)
          .values({ inboxId: inbox.id, contactId: contact.id })
          .returning({ id: conversations.id })
      )[0]
    return conversation ? { contactId: contact.id, conversationId: conversation.id } : null
  })
}

/**
 * Studio's request-context presets, as the app sets them, so a chat or an experiment in Studio runs like the real
 * one: the dev shop's owner asking the operations agent, and a test customer writing to the sales agent (a test
 * run: tools place no real orders and leave no notes on the chat).
 */
async function presetsFile() {
  const shopId = await devShop()
  const { rows } = await getDb().execute<{ id: string; name: string }>(
    sql`select u.id, u.name from members m join users u on u.id = m.user_id
        where m.organization_id = ${shopId ?? ''} and m.role = 'owner' limit 1`,
  )
  const owner = rows[0]
  const chat = shopId ? await testChat(shopId) : null
  const presets = {
    ...(owner
      ? { 'Shop owner': { userId: owner.id, userName: owner.name, role: 'owner', agentKey: 'assistant' } }
      : {}),
    ...(chat ? { 'Test customer': { ...chat, channel: 'whatsapp', withMemory: true, test: true } } : {}),
  }
  const file = join(tmpdir(), 'harbor-studio-presets.json')
  writeFileSync(file, JSON.stringify(presets, null, 2))
  return file
}

const app = new Hono()
app.use('/api/*', cors({ origin: `http://localhost:${UI_PORT}`, credentials: true }))
app.use('/api/*', async (c, next) => {
  if (!LOCAL.has(getConnInfo(c).remote.address ?? '')) return c.notFound()
  const shopId = c.req.header('x-shop-id') ?? (await devShop())
  if (!shopId) return c.json({ error: 'No shop in the dev database' }, 404)
  return inShop(shopId, () => next())
})
await new MastraServer({ app, mastra: getMastra() }).init()

serve({ fetch: app.fetch, port: API_PORT, hostname: '127.0.0.1' }, () => {
  log.info(`Mastra API for Studio on http://127.0.0.1:${API_PORT}/api · Studio on http://localhost:${UI_PORT}`)
})

// The Studio UI, connected to the API above (its default /api prefix).
// The address in full: `localhost` can mean ::1 (IPv6) to a browser, while the API listens on 127.0.0.1 only.
const ui = spawn(
  'mastra',
  [
    'studio',
    '--port',
    String(UI_PORT),
    '--server-host',
    '127.0.0.1',
    '--server-port',
    String(API_PORT),
    '--request-context-presets',
    await presetsFile(),
  ],
  {
    stdio: 'inherit',
  },
)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    ui.kill(signal)
    process.exit(0)
  })
}
