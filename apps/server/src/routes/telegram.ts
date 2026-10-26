import { randomBytes } from 'node:crypto'
import { zValidator } from '@hono/zod-validator'
import { TelegramError, telegram } from '@omni/channels'
import {
  and,
  type Db,
  decryptSecret,
  encryptSecret,
  eq,
  isNotNull,
  requireShopId,
  telegramBots,
  telegramLinks,
  users,
} from '@omni/db'
import { connectTelegramBody, type TelegramStatus, telegramDigestBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const LINK_MINUTES = 15
// No look-alikes (0/O, 1/I), so a code read off a screen types right.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const linkCode = () => Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('')

/** The shop's Telegram bot: connecting it, the daily digest time, and each teammate linking their chat. */
export function telegramRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', async (c) => {
    const [bot] = await db.select().from(telegramBots)
    const links = await db
      .select({
        userId: telegramLinks.userId,
        name: users.name,
        telegramName: telegramLinks.telegramName,
        linkedAt: telegramLinks.linkedAt,
      })
      .from(telegramLinks)
      .innerJoin(users, eq(users.id, telegramLinks.userId))
      .where(isNotNull(telegramLinks.chatId))
    const mine = links.find((l) => l.userId === c.get('user').id)
    return c.json({
      bot: bot ? { username: bot.username, digestTime: bot.digestTime } : null,
      me: { linked: Boolean(mine), telegramName: mine?.telegramName ?? null },
      linked: c.get('ability').can('manage', 'Team')
        ? links.map((l) => ({ ...l, linkedAt: (l.linkedAt ?? new Date()).toISOString() }))
        : [],
    } satisfies TelegramStatus)
  })

  // Checked with Telegram first, so a wrong token is caught here.
  app.put('/bot', can('update', 'Workspace'), zValidator('json', connectTelegramBody), async (c) => {
    const { token } = c.req.valid('json')
    let me: Awaited<ReturnType<typeof telegram.getMe>>
    try {
      me = await telegram.getMe(token)
    } catch (err) {
      return c.json(
        { error: err instanceof TelegramError ? `Telegram said: ${err.message}` : 'Could not reach Telegram' },
        422,
      )
    }
    const [existing] = await db.select().from(telegramBots)
    const values = { tokenEncrypted: encryptSecret(token), botId: String(me.id), username: me.username }
    if (existing) {
      // Another bot: its chats and update position start fresh.
      const sameBot = existing.botId === values.botId
      await db
        .update(telegramBots)
        .set({ ...values, ...(sameBot ? {} : { updateOffset: 0 }) })
        .where(eq(telegramBots.shopId, requireShopId()))
      if (!sameBot) await db.delete(telegramLinks)
    } else {
      await db.insert(telegramBots).values(values)
    }
    return c.json({ username: me.username })
  })

  app.delete('/bot', can('update', 'Workspace'), async (c) => {
    await db.delete(telegramBots)
    await db.delete(telegramLinks)
    return c.json({ ok: true })
  })

  app.patch('/bot', can('update', 'Workspace'), zValidator('json', telegramDigestBody), async (c) => {
    await db.update(telegramBots).set(c.req.valid('json')).where(eq(telegramBots.shopId, requireShopId()))
    return c.json({ ok: true })
  })

  // A one-time code in a t.me link: opening it and pressing Start ties the Telegram chat to this teammate.
  app.post('/link', async (c) => {
    const [bot] = await db.select({ username: telegramBots.username }).from(telegramBots)
    if (!bot) return c.json({ error: 'Connect the shop’s bot first' }, 409)
    const code = linkCode()
    const values = { code, codeExpiresAt: new Date(Date.now() + LINK_MINUTES * 60_000) }
    await db
      .insert(telegramLinks)
      .values({ userId: c.get('user').id, ...values })
      .onConflictDoUpdate({ target: [telegramLinks.shopId, telegramLinks.userId], set: values })
    return c.json({ code, url: `https://t.me/${bot.username}?start=${code}`, minutes: LINK_MINUTES })
  })

  app.delete('/link', async (c) => {
    await db.delete(telegramLinks).where(eq(telegramLinks.userId, c.get('user').id))
    return c.json({ ok: true })
  })

  app.delete('/links/:userId', can('manage', 'Team'), async (c) => {
    await db.delete(telegramLinks).where(eq(telegramLinks.userId, c.req.param('userId')))
    return c.json({ ok: true })
  })

  // Proves the line works: a hello to the signed-in teammate's own Telegram.
  app.post('/test', async (c) => {
    const [bot] = await db.select().from(telegramBots)
    const [link] = await db
      .select({ chatId: telegramLinks.chatId })
      .from(telegramLinks)
      .where(and(eq(telegramLinks.userId, c.get('user').id), isNotNull(telegramLinks.chatId)))
    if (!bot || !link?.chatId) return c.json({ error: 'Link your Telegram first' }, 409)
    try {
      await telegram.sendMessage(
        decryptSecret(bot.tokenEncrypted),
        link.chatId,
        '👋 This is your shop assistant. Ask me anything, e.g. “How were sales this week?”',
      )
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Telegram did not accept it' }, 502)
    }
    return c.json({ ok: true })
  })

  return app
}
