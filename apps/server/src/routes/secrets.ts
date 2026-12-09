import type { ShopifyStore } from '@harbor/connectors'
import {
  aiSettings,
  aiTools,
  catalogSources,
  connectors,
  type Db,
  decryptSecret,
  eq,
  inboxes,
  paymentProviders,
  securityEvents,
  sessions,
  telegramBots,
} from '@harbor/db'
import {
  CONFIRM_MINUTES,
  confirmPasswordBody,
  type EmailInboxConfig,
  type MetaInboxConfig,
  revealSecretBody,
  type SecretName,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { type AuthEnv, auth } from '../auth.ts'
import { can } from '../authorize.ts'
import { rateLimit } from '../rate-limit.ts'

const confirmLimit = rateLimit({ windowMs: 10 * 60_000, max: 5 })
const revealLimit = rateLimit({ windowMs: 60_000, max: 30 })
const CONFIRM_MS = CONFIRM_MINUTES * 60_000

type Found = { value: string; label: string } | null
const open = (encrypted: string | null | undefined) => (encrypted ? decryptSecret(encrypted) : null)

/** Where each saved key lives, and what to call it in the security log. Runs inside the shop. */
async function findSecret(db: Db, name: SecretName, id?: string, field?: string): Promise<Found> {
  const ai = async (column: keyof typeof aiSettings.$inferSelect, label: string) => {
    const [row] = await db.select().from(aiSettings).limit(1)
    const value = open(row?.[column] as string | null)
    return value ? { value, label } : null
  }
  switch (name) {
    case 'ai.writing':
      return ai('apiKeyEncrypted', 'AI key · Writing')
    case 'ai.photos':
      return ai('photoKeyEncrypted', 'AI key · Photos')
    case 'ai.search':
      return ai('embeddingKeyEncrypted', 'AI key · Search')
    case 'ai.voice':
      return ai('voiceKeyEncrypted', 'AI key · Voice notes')
    case 'ai.decisions':
      return ai('checksKeyEncrypted', 'AI key · Decisions')
    case 'inbox.token':
    case 'inbox.password': {
      if (!id) return null
      const [row] = await db.select().from(inboxes).where(eq(inboxes.id, id))
      if (!row) return null
      const value =
        name === 'inbox.token'
          ? open((row.config as MetaInboxConfig).accessTokenEncrypted)
          : open((row.config as EmailInboxConfig).passwordEncrypted)
      return value
        ? { value, label: `${name === 'inbox.token' ? 'Access token' : 'Email password'} · ${row.name}` }
        : null
    }
    case 'payment.key': {
      if (!id || !field) return null
      const [row] = await db.select().from(paymentProviders).where(eq(paymentProviders.provider, id))
      const creds = row?.credentialsEncrypted
        ? (JSON.parse(decryptSecret(row.credentialsEncrypted)) as Record<string, string>)
        : {}
      const value = creds[field]
      return value ? { value, label: `Payment key · ${id} · ${field}` } : null
    }
    case 'connector.key':
    case 'connector.address': {
      if (!id) return null
      const [row] = await db.select().from(connectors).where(eq(connectors.id, id))
      if (!row) return null
      const value = open(name === 'connector.key' ? row.secretEncrypted : row.urlEncrypted)
      return value ? { value, label: `Connector ${name === 'connector.key' ? 'key' : 'address'} · ${row.name}` } : null
    }
    case 'tool.key': {
      if (!id) return null
      const [row] = await db.select().from(aiTools).where(eq(aiTools.id, id))
      const value = open(row?.secretEncrypted)
      return row && value ? { value, label: `AI tool key · ${row.name}` } : null
    }
    case 'telegram.token': {
      const [row] = await db.select().from(telegramBots).limit(1)
      const value = open(row?.tokenEncrypted)
      return row && value ? { value, label: `Telegram bot token · @${row.username}` } : null
    }
    case 'store.key':
    case 'store.secret': {
      // The store in use, or a saved one by its id.
      const [row] = await db
        .select()
        .from(catalogSources)
        .where(id ? eq(catalogSources.id, id) : eq(catalogSources.enabled, true))
        .limit(1)
      if (row?.kind === 'shopify') {
        const creds = JSON.parse(decryptSecret(row.credentialsEncrypted)) as ShopifyStore
        const value = name === 'store.key' ? (creds.token ?? creds.clientId) : creds.clientSecret
        if (!value) return null
        const label = creds.token
          ? 'Shopify Admin API token'
          : name === 'store.key'
            ? 'Shopify client ID'
            : 'Shopify client secret'
        return { value, label }
      }
      if (row?.kind !== 'woocommerce') return null
      const creds = JSON.parse(decryptSecret(row.credentialsEncrypted)) as { key: string; secret: string }
      return {
        value: name === 'store.key' ? creds.key : creds.secret,
        label: `WooCommerce ${name === 'store.key' ? 'consumer key' : 'consumer secret'}`,
      }
    }
  }
}

/**
 * Showing saved keys again, one way everywhere: owners and admins only; the password is confirmed once per sign-in
 * and then counts for 15 minutes (each look restarts the clock, like GitHub's sudo mode); answers aren't cached;
 * every look is written to the shop's security log.
 */
export function secretRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  const signIn = async (sessionId: string) => {
    const [row] = await db
      .select({ at: sessions.confirmedAt, ip: sessions.ipAddress })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
    return row
  }
  const confirmedAt = async (sessionId: string) => (await signIn(sessionId))?.at ?? null

  app.get('/confirmed', can('update', 'Workspace'), async (c) => {
    const at = await confirmedAt(c.get('sessionId'))
    return c.json({
      until: at && Date.now() - at.getTime() < CONFIRM_MS ? new Date(at.getTime() + CONFIRM_MS).toISOString() : null,
    })
  })

  app.post('/confirm', can('update', 'Workspace'), zValidator('json', confirmPasswordBody), async (c) => {
    const user = c.get('user')
    if (!confirmLimit(user.id)) return c.json({ error: 'Too many tries. Wait a few minutes.' }, 429)
    const ok = await auth.api
      .verifyPassword({ body: { password: c.req.valid('json').password }, headers: c.req.raw.headers })
      .then(
        () => true,
        () => false,
      )
    if (!ok) return c.json({ error: 'Wrong password' }, 403)
    await db
      .update(sessions)
      .set({ confirmedAt: new Date() })
      .where(eq(sessions.id, c.get('sessionId')))
    return c.json({ ok: true })
  })

  app.post('/reveal', can('update', 'Workspace'), zValidator('json', revealSecretBody), async (c) => {
    const user = c.get('user')
    if (!revealLimit(user.id)) return c.json({ error: 'Too many requests' }, 429)
    const sessionId = c.get('sessionId')
    const session = await signIn(sessionId)
    const at = session?.at
    if (!at || Date.now() - at.getTime() >= CONFIRM_MS) {
      return c.json({ error: 'Confirm your password first', code: 'CONFIRM_PASSWORD' }, 403)
    }
    const { name, id, field } = c.req.valid('json')
    const found = await findSecret(db, name, id, field)
    if (!found) return c.json({ error: 'Nothing saved' }, 404)
    await db.update(sessions).set({ confirmedAt: new Date() }).where(eq(sessions.id, sessionId))
    await db
      .insert(securityEvents)
      .values({ userId: user.id, action: 'secret.viewed', target: found.label, ipAddress: session?.ip ?? null })
    c.header('Cache-Control', 'no-store')
    return c.json({ value: found.value })
  })

  return app
}
