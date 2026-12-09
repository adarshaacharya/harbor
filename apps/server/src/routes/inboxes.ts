import { randomBytes } from 'node:crypto'
import { type EmailAccount, verifyEmailAccount, verifyMetaAccount } from '@harbor/channels'
import { and, conversations, type Db, decryptSecret, desc, encryptSecret, eq, inboxes, sql } from '@harbor/db'
import {
  connectEmailBody,
  connectMetaBody,
  createWidgetInboxBody,
  type EmailInboxConfig,
  type EmailInboxPublic,
  type InboxItem,
  META_CHANNELS,
  type MetaInboxConfig,
  type MetaInboxPublic,
  updateInboxBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'
import { publicMetaApp, saveMetaAppSecret, shopMetaApp } from '../meta-app.ts'

type Stats = { chats30d: number; lastMessageAt: Date | string | null }

/** Email passwords, access tokens and polling state stay on the server. */
function publicConfig(row: typeof inboxes.$inferSelect): Record<string, unknown> {
  if ((META_CHANNELS as readonly string[]).includes(row.channel)) {
    const { accessTokenEncrypted, tokenHint, businessAccountId, health } = row.config as MetaInboxConfig
    return {
      connected: Boolean(accessTokenEncrypted),
      tokenHint: tokenHint ?? null,
      businessAccountId: businessAccountId ?? null,
      health: health ?? null,
    } satisfies MetaInboxPublic
  }
  if (row.channel !== 'email') return row.config
  const { address, username, fromName, imap, smtp, lastCheckedAt, lastError, passwordEncrypted } =
    row.config as EmailInboxConfig
  return {
    address,
    username,
    fromName,
    imap,
    smtp,
    lastCheckedAt,
    lastError,
    connected: Boolean(passwordEncrypted),
  } satisfies EmailInboxPublic & { connected: boolean }
}

const toItem = (row: typeof inboxes.$inferSelect, stats?: Stats): InboxItem => ({
  id: row.id,
  channel: row.channel,
  name: row.name,
  externalAccountId: row.externalAccountId,
  aiEnabled: row.aiEnabled,
  aiDrafts: row.aiDrafts,
  config: publicConfig(row),
  createdAt: row.createdAt.toISOString(),
  chats30d: stats?.chats30d ?? 0,
  lastMessageAt: stats?.lastMessageAt ? new Date(stats.lastMessageAt).toISOString() : null,
  problem: problemOf(row),
})

/** A connected channel that can't work right now: a Meta account that failed to send, a mailbox that can't sign in. */
function problemOf(row: typeof inboxes.$inferSelect): string | null {
  if (row.channel === 'email') {
    const { passwordEncrypted, lastError } = row.config as EmailInboxConfig
    return passwordEncrypted && lastError ? lastError : null
  }
  const config = row.config as MetaInboxConfig
  return config.disconnectedAt ? null : (config.problem?.message ?? null)
}

export function inboxRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const rows = await db
      .select({
        inbox: inboxes,
        chats30d: sql<number>`(count(${conversations.id}) filter (where ${conversations.lastMessageAt} > now() - interval '30 days'))::int`,
        lastMessageAt: sql<string | null>`max(${conversations.lastMessageAt})`,
      })
      .from(inboxes)
      .leftJoin(conversations, eq(conversations.inboxId, inboxes.id))
      .groupBy(inboxes.id)
      .orderBy(desc(inboxes.createdAt))
    return c.json(rows.map((r) => toItem(r.inbox, r)))
  })

  // A widget inbox is identified by a public key that goes into the embed snippet.
  app.post('/widget', can('create', 'Inbox'), zValidator('json', createWidgetInboxBody), async (c) => {
    const { name, ...config } = c.req.valid('json')
    const [row] = await db
      .insert(inboxes)
      .values({
        channel: 'widget',
        name,
        externalAccountId: `wk_${randomBytes(12).toString('base64url')}`,
        config,
      })
      .returning()
    if (!row) return c.json({ error: 'Could not create the widget' }, 500)
    return c.json(toItem(row), 201)
  })

  // What visitors see changes on their next page load; the key, and so the snippet, stays.
  app.put('/:id/widget', can('update', 'Inbox'), zValidator('json', createWidgetInboxBody), async (c) => {
    const { name, ...config } = c.req.valid('json')
    const [row] = await db
      .update(inboxes)
      .set({ name, config })
      .where(and(eq(inboxes.id, c.req.param('id')), eq(inboxes.channel, 'widget')))
      .returning()
    if (!row) return c.json({ error: 'No such website chat' }, 404)
    return c.json(toItem(row))
  })

  // Logs in to IMAP and SMTP before saving, so a wrong password is caught here and not on the first send.
  // Connecting an address again updates its settings and keeps its history.
  app.post('/email', can('create', 'Inbox'), zValidator('json', connectEmailBody), async (c) => {
    const body = c.req.valid('json')
    const address = body.address.toLowerCase()
    const [existing] = await db
      .select()
      .from(inboxes)
      .where(sql`${inboxes.channel} = 'email' and ${inboxes.externalAccountId} = ${address}`)
    // Changing a connected mailbox without typing the password again keeps the saved one.
    const saved = (existing?.config as EmailInboxConfig | undefined)?.passwordEncrypted
    const password = body.password || (saved ? decryptSecret(saved) : '')
    if (!password) return c.json({ error: 'Enter the password' }, 422)
    const account: EmailAccount = {
      address,
      username: body.username || address,
      password,
      fromName: body.fromName || undefined,
      imap: body.imap,
      smtp: body.smtp,
    }
    const problem = await verifyEmailAccount(account)
    if (problem) return c.json({ error: problem }, 422)

    const config: EmailInboxConfig = {
      address,
      username: account.username,
      passwordEncrypted: encryptSecret(password),
      fromName: account.fromName,
      imap: body.imap,
      smtp: body.smtp,
      // Same mailbox: keep the polling position so nothing is fetched twice.
      state: (existing?.config as EmailInboxConfig | undefined)?.state,
      lastError: null,
    }
    const [row] = await db
      .insert(inboxes)
      .values({ channel: 'email', name: body.fromName || address, externalAccountId: address, config })
      .onConflictDoUpdate({ target: [inboxes.channel, inboxes.externalAccountId], set: { config } })
      .returning()
    if (!row) return c.json({ error: 'Could not save the mailbox' }, 500)
    return c.json(toItem(row), existing ? 200 : 201)
  })

  // A shop's own WhatsApp number, Page or Instagram account, with its own token. Meta is asked first, so a
  // wrong ID or token is caught here. An account another shop connected cannot be taken over.
  // The shop's Meta app: the webhook address and verify token to paste into Meta, and whether its secret is saved.
  app.get('/meta-app', can('create', 'Inbox'), async (c) => c.json(publicMetaApp(await shopMetaApp(db))))

  app.post('/meta', can('create', 'Inbox'), zValidator('json', connectMetaBody), async (c) => {
    const { channel, accountId, businessAccountId, appSecret, ...body } = c.req.valid('json')
    // Without the app secret Meta's messages can't be checked, so they would all be turned away.
    if (!appSecret && !(await shopMetaApp(db)).secretHint) return c.json({ error: 'Paste your Meta app secret' }, 422)
    // Reconnecting without pasting a new token keeps the saved one.
    const [before] = await db
      .select({ config: inboxes.config })
      .from(inboxes)
      .where(sql`${inboxes.channel} = ${channel} and ${inboxes.externalAccountId} = ${accountId}`)
    const saved = (before?.config as MetaInboxConfig | undefined)?.accessTokenEncrypted
    const accessToken = body.accessToken || (saved ? decryptSecret(saved) : '')
    if (!accessToken) return c.json({ error: 'Paste the access token' }, 422)
    let name: string
    try {
      name = await verifyMetaAccount(channel, accountId, { accessToken, businessAccountId })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Meta did not accept this token' }, 422)
    }
    if (appSecret) await saveMetaAppSecret(db, appSecret)
    const config: MetaInboxConfig = {
      accessTokenEncrypted: encryptSecret(accessToken),
      tokenHint: accessToken.slice(-4),
      businessAccountId,
      connectedAt: new Date().toISOString(),
    }
    try {
      const [existing] = await db
        .select({ id: inboxes.id, config: inboxes.config })
        .from(inboxes)
        .where(sql`${inboxes.channel} = ${channel} and ${inboxes.externalAccountId} = ${accountId}`)
      const [row] = existing
        ? await db
            .update(inboxes)
            .set({ config: { ...existing.config, ...config, disconnectedAt: undefined, problem: undefined } })
            .where(eq(inboxes.id, existing.id))
            .returning()
        : await db.insert(inboxes).values({ channel, name, externalAccountId: accountId, config }).returning()
      if (!row) return c.json({ error: 'Could not save the channel' }, 500)
      return c.json(toItem(row), existing ? 200 : 201)
    } catch {
      // The unique account index: the row exists, but in another shop (row-level security hides it).
      return c.json({ error: 'This account is already connected to another shop' }, 409)
    }
  })

  // Stops checking and sending mail but keeps the conversations; connect again to resume.
  app.post('/:id/disconnect', can('update', 'Inbox'), async (c) => {
    const [inbox] = await db
      .select()
      .from(inboxes)
      .where(eq(inboxes.id, c.req.param('id')))
    if (!inbox) return c.json({ error: 'Channel not found' }, 404)
    if (inbox.channel === 'widget') return c.json({ error: 'Delete a widget instead' }, 400)
    // Mail: the password goes. WhatsApp, Messenger, Instagram: the token goes.
    const {
      passwordEncrypted: _p,
      accessTokenEncrypted: _t,
      ...config
    } = inbox.config as EmailInboxConfig & MetaInboxConfig
    const disconnected = inbox.channel === 'email' ? config : { ...config, disconnectedAt: new Date().toISOString() }
    const [row] = await db.update(inboxes).set({ config: disconnected }).where(eq(inboxes.id, inbox.id)).returning()
    if (!row) return c.json({ error: 'Channel not found' }, 404)
    return c.json(toItem(row))
  })

  /** Turn AI replies on or off for a whole channel, or rename it. */
  app.patch('/:id', can('update', 'Inbox'), zValidator('json', updateInboxBody), async (c) => {
    const [row] = await db
      .update(inboxes)
      .set(c.req.valid('json'))
      .where(eq(inboxes.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Channel not found' }, 404)
    return c.json(toItem(row))
  })

  return app
}
