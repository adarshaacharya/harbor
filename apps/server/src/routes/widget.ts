import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { ArtifactProblem, answerArtifact, artifactCard } from '@harbor/ai'
import { wooOrderWithKey } from '@harbor/connectors'
import {
  aiOn,
  and,
  artifactCards,
  artifactRuns,
  asc,
  chatCodes,
  contactIdentities,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  getAiSettingsCached,
  inArray,
  inboxes,
  inShop,
  knowledgeInForce,
  knowledgeSources,
  messages,
  requestCode,
  requireShopId,
  sitePurchases,
  siteVisits,
  sql,
  waitingCode,
  webhookEvents,
} from '@harbor/db'
import { env } from '@harbor/env'
import {
  type CodeSendJob,
  factValues,
  type InboundWebhookJob,
  QUEUES,
  type WidgetConfig,
  type WidgetInboundPayload,
  type WidgetMessage,
  type WidgetSession,
  widgetMessageBody,
  widgetPurchaseBody,
  widgetVisitBody,
  withFactSources,
} from '@harbor/shared'
import { getConnInfo } from '@hono/node-server/conninfo'
import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { cors } from 'hono/cors'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import { rateLimit } from '../rate-limit.ts'
import { imageBodyLimit, storeImage } from './uploads.ts'

type Deps = { db: Db; boss: PgBoss; secret: string }

/** Few enough to fit under the greeting without scrolling. */
const SUGGESTIONS = 4

/**
 * Public API for the website chat widget. It runs on other people's websites, so CORS is open and
 * there are no cookies: each visitor holds a signed token that only unlocks their own conversation.
 */
export function widgetRoutes({ db, boss, secret }: Deps) {
  const app = new Hono()
  app.use(
    '*',
    cors({
      origin: '*',
      allowHeaders: ['Content-Type', 'Authorization', 'X-Harbor-Page'],
      allowMethods: ['GET', 'POST'],
      exposeHeaders: ['X-Chat-Mode', 'X-Code-Sent-To', 'X-Code-Resend-At'],
    }),
  )
  // The widget key says which shop's inbox this is; everything after runs inside that shop.
  app.use('/:key/*', async (c, next) => {
    const [inbox] = await db
      .select({ shopId: inboxes.shopId })
      .from(inboxes)
      .where(and(eq(inboxes.channel, 'widget'), eq(inboxes.externalAccountId, c.req.param('key') ?? '')))
    if (!inbox) return c.json({ error: 'Unknown widget' }, 404)
    await inShop(inbox.shopId, () => next())
  })

  const sign = (inboxKey: string, visitorId: string) =>
    createHmac('sha256', secret).update(`widget:${inboxKey}:${visitorId}`).digest('base64url')

  function visitorFrom(inboxKey: string, header: string | undefined) {
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined
    const [visitorId, signature] = token?.split('.') ?? []
    if (!visitorId || !signature) return null
    const expected = Buffer.from(sign(inboxKey, visitorId))
    const received = Buffer.from(signature)
    return expected.length === received.length && timingSafeEqual(expected, received) ? visitorId : null
  }

  async function findInbox(key: string) {
    const [inbox] = await db
      .select()
      .from(inboxes)
      .where(and(eq(inboxes.channel, 'widget'), eq(inboxes.externalAccountId, key)))
    return inbox
  }

  const sessionLimit = rateLimit({ windowMs: 60_000, max: 20 })
  const messageLimit = rateLimit({ windowMs: 60_000, max: 30 })
  const uploadLimit = rateLimit({ windowMs: 60_000, max: 10 })
  // Forwarding headers are client-controlled unless a trusted proxy (e.g. Cloudflare Tunnel) sets them.
  const trustProxy = env.TRUST_PROXY
  const clientIp = (c: Context) =>
    (trustProxy && (c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim())) ||
    getConnInfo(c).remote.address ||
    'unknown'

  app.get('/:key/config', async (c) => {
    const inbox = await findInbox(c.req.param('key'))
    if (!inbox) return c.json({ error: 'Unknown widget' }, 404)
    const config = inbox.config as Partial<WidgetConfig>
    // Only what the owner already made public, so the chips never show a private note's title.
    const help = await db
      .select({ title: knowledgeSources.title })
      .from(knowledgeSources)
      .where(and(eq(knowledgeSources.public, true), knowledgeInForce))
      .orderBy(asc(knowledgeSources.title))
      .limit(SUGGESTIONS)
    return c.json({
      name: inbox.name,
      greeting: config.greeting ?? 'Hi! How can we help you today?',
      color: config.color ?? '#D4441F',
      suggestions: help.map((h) => h.title),
      askFirst: config.askFirst ?? false,
      countVisits: config.countVisits ?? true,
    } satisfies WidgetConfig)
  })

  // Returns the visitor's existing identity when its token is valid, otherwise a new one.
  // No contact is created here; that happens on the first real message.
  app.post('/:key/session', zValidator('json', z.object({ token: z.string().max(200).optional() })), async (c) => {
    const key = c.req.param('key')
    if (!sessionLimit(clientIp(c))) return c.json({ error: 'Too many requests' }, 429)
    if (!(await findInbox(key))) return c.json({ error: 'Unknown widget' }, 404)
    const { token } = c.req.valid('json')
    const existing = token ? visitorFrom(key, `Bearer ${token}`) : null
    const visitorId = existing ?? randomUUID()
    return c.json({
      token: `${visitorId}.${sign(key, visitorId)}`,
      known: existing ? await knownVisitor(existing) : undefined,
    } satisfies WidgetSession)
  })

  /**
   * A returning visitor, by the token their browser kept: only a first name to welcome them and whether an email is
   * on file. The same browser already shows them their whole chat, so this tells it nothing new.
   */
  async function knownVisitor(visitorId: string) {
    const [contact] = await db
      .select({ name: contacts.name, email: contacts.email })
      .from(contactIdentities)
      .innerJoin(contacts, eq(contacts.id, contactIdentities.contactId))
      .where(and(eq(contactIdentities.channel, 'widget'), eq(contactIdentities.externalId, visitorId)))
    if (!contact) return undefined
    const first = contact.name?.trim().split(/\s+/)[0] ?? ''
    // Not a handle, a number or an address someone saved as the name.
    const firstName = /^\p{L}[\p{L}\p{M}'’.-]{0,29}$/u.test(first) ? first : null
    return { firstName, hasEmail: Boolean(contact.email) }
  }

  app.get('/:key/messages', async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    const inbox = await findInbox(key)
    if (!inbox) return c.json({ error: 'Unknown widget' }, 404)

    const [identity] = await db
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.channel, 'widget'), eq(contactIdentities.externalId, visitorId)))
    // "ai" while the AI answers, "team" once a teammate handles the chat: the widget then stops promising
    // instant replies.
    const aiAnswers = inbox.aiEnabled && aiOn(await getAiSettingsCached(db))
    c.header('X-Chat-Mode', aiAnswers ? 'ai' : 'team')
    if (!identity) return c.json([])

    const convIds = await db
      .select({ id: conversations.id, aiEnabled: conversations.aiEnabled, lastMessageAt: conversations.lastMessageAt })
      .from(conversations)
      .where(and(eq(conversations.inboxId, inbox.id), eq(conversations.contactId, identity.contactId)))
    if (convIds.length === 0) return c.json([])
    const latest = [...convIds].sort((a, b) => (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0))[0]
    if (latest && !latest.aiEnabled) c.header('X-Chat-Mode', 'team')
    // A one-time code this chat waits for: the page shows a box to type it, and when another can be sent.
    const code = latest && (await waitingCode(db, latest.id))
    if (code) {
      c.header('X-Code-Sent-To', encodeURIComponent(code.to))
      c.header('X-Code-Resend-At', code.resendAt.toISOString())
    }
    // They're on the page: a reply now reaches them here, not by email. Written at most every 20 seconds.
    if (latest) {
      const page = c.req.header('x-harbor-page')
      await db
        .update(conversations)
        .set({
          visitorSeenAt: new Date(),
          ...(page && /^https?:\/\//.test(page) ? { visitorPage: page.slice(0, 500) } : {}),
        })
        .where(
          and(
            eq(conversations.id, latest.id),
            sql`(${conversations.visitorSeenAt} is null or ${conversations.visitorSeenAt} < now() - interval '20 seconds')`,
          ),
        )
    }

    const rows = await db
      .select()
      .from(messages)
      .where(
        inArray(
          messages.conversationId,
          convIds.map((r) => r.id),
        ),
      )
      .orderBy(messages.createdAt)
      .limit(300)

    const cards = await artifactCards(
      db,
      rows.map((m) => m.artifactRunId),
    )
    return c.json(
      rows
        // Visitors never see activity lines or teammates' private notes.
        .filter((m) => m.senderType !== 'system' && !m.isPrivate)
        .map(
          (m): WidgetMessage => ({
            id: m.id,
            from: m.direction === 'inbound' ? 'visitor' : 'business',
            senderType: m.senderType,
            content: m.content,
            // Only stored files; a teammate's view of a failed download means nothing to the visitor.
            attachments: m.attachments.filter((a) => a.url),
            artifact: m.artifactRunId ? (cards.get(m.artifactRunId) ?? null) : null,
            ...(m.choices?.length ? { choices: m.choices } : {}),
            createdAt: m.createdAt.toISOString(),
          }),
        ),
    )
  })

  // The visitor's email, given once in the chat, so a reply reaches them after they leave the page.
  app.post('/:key/email', zValidator('json', z.object({ email: z.email().max(200) })), async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    if (!messageLimit(`${visitorId}:${clientIp(c)}`)) return c.json({ error: 'Too many requests' }, 429)
    const [identity] = await db
      .select({ contactId: contactIdentities.contactId })
      .from(contactIdentities)
      .where(and(eq(contactIdentities.channel, 'widget'), eq(contactIdentities.externalId, visitorId)))
    // They write first, so the contact exists; asked before that, there is no one to save it on.
    if (!identity) return c.json({ error: 'Send a message first' }, 409)
    const [current] = await db.select().from(contacts).where(eq(contacts.id, identity.contactId))
    if (!current) return c.json({ error: 'Send a message first' }, 409)
    const email = c.req.valid('json').email
    const sources = withFactSources(
      factValues(current, current.attributes),
      factValues({ ...current, email }, current.attributes),
      current.attributes.sources,
      { channel: 'widget', at: new Date().toISOString(), by: 'customer' },
    )
    await db
      .update(contacts)
      .set({ email, attributes: { ...current.attributes, sources } })
      .where(eq(contacts.id, identity.contactId))
    return c.json({ ok: true })
  })

  // A page the visitor is on, counted once a day per visitor (anonymous), while the website chat counts visits.
  app.post('/:key/visit', zValidator('json', widgetVisitBody), async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    if (!sessionLimit(clientIp(c))) return c.json({ error: 'Too many requests' }, 429)
    const inbox = await findInbox(key)
    if ((inbox?.config as Partial<WidgetConfig> | undefined)?.countVisits === false) return c.json({ ok: false })
    const cart = c.req.valid('json').cart === true
    await db
      .insert(siteVisits)
      .values({ visitorId, day: sql`current_date`, cart })
      .onConflictDoUpdate({
        target: [siteVisits.shopId, siteVisits.visitorId, siteVisits.day],
        set: { pages: sql`${siteVisits.pages} + 1`, cart: sql`${siteVisits.cart} or ${cart}` },
      })
    return c.json({ ok: true })
  })

  // A purchase on the shop's site by this visitor: WooCommerce's "order received" page (checked with the store), or
  // a line the owner put on their thank-you page. Counted once per order.
  app.post('/:key/purchase', zValidator('json', widgetPurchaseBody), async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    if (!messageLimit(`${visitorId}:${clientIp(c)}`)) return c.json({ error: 'Too many requests' }, 429)
    const inbox = await findInbox(key)
    if ((inbox?.config as Partial<WidgetConfig> | undefined)?.countVisits === false) return c.json({ ok: false })
    const body = c.req.valid('json')
    const order =
      body.source === 'woocommerce'
        ? await wooOrderWithKey(db, body.order, body.key)
        : { id: body.order, total: body.total ?? null }
    if (!order) return c.json({ error: 'No such order' }, 404)
    await db
      .insert(sitePurchases)
      .values({ visitorId, source: body.source, orderRef: order.id, total: order.total })
      .onConflictDoNothing()
    return c.json({ ok: true })
  })

  // "Resend" under the code box: another code to the same phone or email, with the same limits. No AI.
  app.post('/:key/code/resend', async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    if (!messageLimit(`${visitorId}:${clientIp(c)}`)) return c.json({ error: 'Too many requests' }, 429)
    const [last] = await db
      .select({
        conversationId: chatCodes.conversationId,
        contactId: chatCodes.contactId,
        via: chatCodes.via,
        target: chatCodes.target,
      })
      .from(chatCodes)
      .innerJoin(contactIdentities, eq(contactIdentities.contactId, chatCodes.contactId))
      .where(and(eq(contactIdentities.channel, 'widget'), eq(contactIdentities.externalId, visitorId)))
      .orderBy(desc(chatCodes.createdAt))
      .limit(1)
    if (!last) return c.json({ error: 'No code to send again' }, 404)
    const asked = await requestCode(db, last)
    if (!asked.ok) return c.json({ error: asked.why }, 429)
    await boss.send(QUEUES.codeSend, { shopId: requireShopId(), codeId: asked.id } satisfies CodeSendJob, {
      retryLimit: 0,
    })
    return c.json({ to: asked.to })
  })

  // A photo the visitor attaches; its path is then sent in the message body.
  app.post('/:key/uploads', imageBodyLimit, async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    if (!uploadLimit(`${visitorId}:${clientIp(c)}`)) return c.json({ error: 'Too many uploads' }, 429)
    if (!(await findInbox(key))) return c.json({ error: 'Unknown widget' }, 404)
    return storeImage(c)
  })

  // A tap (or what they typed) on an artifact card: only on a card in the visitor's own chat. Runs the next steps
  // with no AI and returns the card as it is now.
  app.post(
    '/:key/artifacts/:runId/answer',
    zValidator('json', z.object({ answer: z.string().trim().min(1).max(500) })),
    async (c) => {
      const key = c.req.param('key')
      const visitorId = visitorFrom(key, c.req.header('authorization'))
      if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
      if (!messageLimit(`${visitorId}:${clientIp(c)}`)) return c.json({ error: 'Too many taps' }, 429)
      const inbox = await findInbox(key)
      if (!inbox) return c.json({ error: 'Unknown widget' }, 404)
      const runId = c.req.param('runId')
      const [mine] = await db
        .select({ id: artifactRuns.id })
        .from(artifactRuns)
        .innerJoin(conversations, eq(conversations.id, artifactRuns.conversationId))
        .innerJoin(
          contactIdentities,
          and(
            eq(contactIdentities.contactId, conversations.contactId),
            eq(contactIdentities.channel, 'widget'),
            eq(contactIdentities.externalId, visitorId),
          ),
        )
        .where(and(eq(artifactRuns.id, runId), eq(conversations.inboxId, inbox.id), eq(artifactRuns.test, false)))
      if (!mine) return c.json({ error: 'Card not found' }, 404)
      try {
        const card = await answerArtifact(runId, c.req.valid('json').answer)
        // Handed back to the AI (after a compare, say): what they picked goes into the chat as theirs, and the AI
        // answers it as it does any message.
        if (card.continues) await queueVisitorMessage({ inboxKey: key, visitorId, text: card.continues })
        return c.json(card)
      } catch (err) {
        if (err instanceof ArtifactProblem) return c.json({ error: err.message, card: await artifactCard(runId) }, 400)
        throw err
      }
    },
  )

  // Stored as a raw event and processed by the worker, exactly like a WhatsApp webhook.
  app.post('/:key/messages', zValidator('json', widgetMessageBody), async (c) => {
    const key = c.req.param('key')
    const visitorId = visitorFrom(key, c.req.header('authorization'))
    if (!visitorId) return c.json({ error: 'Invalid visitor token' }, 401)
    if (!messageLimit(`${visitorId}:${clientIp(c)}`)) return c.json({ error: 'Too many messages' }, 429)
    if (!(await findInbox(key))) return c.json({ error: 'Unknown widget' }, 404)
    const { text, images, visitor } = c.req.valid('json')
    await queueVisitorMessage({ inboxKey: key, visitorId, text, images, visitor })
    return c.json({ ok: true }, 202)
  })

  /** A visitor's message, stored as a raw event and processed by the worker like a WhatsApp webhook. */
  async function queueVisitorMessage(input: Omit<WidgetInboundPayload, 'messageId' | 'sentAt'>) {
    const payload: WidgetInboundPayload = {
      ...input,
      messageId: `widget:${randomUUID()}`,
      sentAt: new Date().toISOString(),
    }
    const [event] = await db
      .insert(webhookEvents)
      .values({ source: 'widget', payload })
      .returning({ id: webhookEvents.id })
    if (event) await boss.send(QUEUES.inboundWebhook, { eventId: event.id } satisfies InboundWebhookJob)
  }

  return app
}
