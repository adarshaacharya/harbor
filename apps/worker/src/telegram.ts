import { ApprovalError, askShopAssistant, decideApproval } from '@omni/ai'
import { escapeTelegram, TelegramError, type TelegramUpdate, telegram, toTelegramHtml } from '@omni/channels'
import {
  and,
  answerQuestion,
  assistantTurns,
  confirmOrder,
  type Db,
  decryptSecret,
  desc,
  eq,
  getOrder,
  getWorkspace,
  gt,
  inShop,
  members,
  OrderError,
  opsRounds,
  ownerQuestions,
  requireShopId,
  shopDate,
  sql,
  telegramBots,
  telegramLinks,
  users,
} from '@omni/db'
import { formatMoney, type OwnerAnswerJob, QUEUES } from '@omni/shared'
import { defineAbilityFor } from '@omni/shared/ability'
import type { PgBoss } from 'pg-boss'

const POLL_MS = 3_000
const publicUrl = () => process.env.PUBLIC_URL ?? 'http://localhost:3000'
/** Earlier turns the assistant sees: the last few, within a few hours, like a chat picking up where it left off. */
const HISTORY_TURNS = 12
const HISTORY_HOURS = 6

type Bot = typeof telegramBots.$inferSelect & { token: string }

/** Someone linked in this shop: who they are now and their role here (they may have been removed). */
async function linkedTeammate(db: Db, chatId: string) {
  const [link] = await db
    .select({ userId: telegramLinks.userId, name: users.name, banned: users.banned })
    .from(telegramLinks)
    .innerJoin(users, eq(users.id, telegramLinks.userId))
    .where(eq(telegramLinks.chatId, chatId))
  if (!link || link.banned) return undefined
  const [member] = await db
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.userId, link.userId), eq(members.organizationId, requireShopId())))
  return member ? { id: link.userId, name: link.name, role: member.role } : undefined
}

/** `/start CODE` from the link the app showed: ties this Telegram chat to that teammate. */
async function linkChat(db: Db, bot: Bot, chatId: string, code: string, telegramName: string) {
  const [link] = await db
    .update(telegramLinks)
    .set({ chatId, telegramName, linkedAt: new Date(), code: null, codeExpiresAt: null })
    .where(and(eq(telegramLinks.code, code.trim().toUpperCase()), gt(telegramLinks.codeExpiresAt, new Date())))
    .returning({ userId: telegramLinks.userId })
  if (!link) {
    await telegram.sendMessage(
      bot.token,
      chatId,
      'That link has expired. Open Settings → Telegram in the app and tap “Link my Telegram” again.',
    )
    return
  }
  // One teammate per Telegram chat: an older link from this chat goes.
  await db
    .delete(telegramLinks)
    .where(and(eq(telegramLinks.chatId, chatId), sql`${telegramLinks.userId} <> ${link.userId}`))
  const [person] = await db.select({ name: users.name }).from(users).where(eq(users.id, link.userId))
  const shop = await getWorkspace(db)
  await telegram.sendMessage(
    bot.token,
    chatId,
    `✅ Linked, ${escapeTelegram(person?.name ?? 'there')}. I’m the assistant for <b>${escapeTelegram(shop.name)}</b>.\n\nAsk me anything about chats, orders, sales or stock, or tell me what to change. I’ll also send you alerts and a short daily summary.`,
  )
}

/** A teammate's message: answered by the shop assistant, with the recent conversation for context. */
async function answer(db: Db, boss: PgBoss, bot: Bot, chatId: string, text: string) {
  const teammate = await linkedTeammate(db, chatId)
  if (!teammate) {
    await telegram.sendMessage(
      bot.token,
      chatId,
      'This bot is private to a shop’s team. To use it, open Settings → Telegram in the app and tap “Link my Telegram”.',
    )
    return
  }
  void telegram.typing(bot.token, chatId)
  const earlier = await db
    .select({ role: assistantTurns.role, content: assistantTurns.content })
    .from(assistantTurns)
    .where(
      and(
        eq(assistantTurns.userId, teammate.id),
        gt(assistantTurns.createdAt, new Date(Date.now() - HISTORY_HOURS * 3_600_000)),
      ),
    )
    .orderBy(desc(assistantTurns.createdAt))
    .limit(HISTORY_TURNS)
  const history = [...earlier.reverse(), { role: 'user' as const, content: text }]
  const reply = await askShopAssistant(history, {
    userId: teammate.id,
    userName: teammate.name,
    role: teammate.role,
    queue: boss,
  })
  const content = reply.text || 'Sorry, I could not answer that.'
  await db.insert(assistantTurns).values([
    { userId: teammate.id, role: 'user', content: text },
    { userId: teammate.id, role: 'assistant', content },
  ])
  await telegram.sendMessage(bot.token, chatId, toTelegramHtml(content, publicUrl()))
}

/** Question alerts end with this tag, so a Reply to one finds its question. */
export const QUESTION_TAG = /#Q([0-9a-f]{8})\b/

async function answerOnTelegram(db: Db, boss: PgBoss, bot: Bot, chatId: string, shortId: string, answer: string) {
  const teammate = await linkedTeammate(db, chatId)
  if (!teammate) return
  const [question] = await db
    .select({ id: ownerQuestions.id, status: ownerQuestions.status })
    .from(ownerQuestions)
    .where(sql`${ownerQuestions.id}::text like ${`${shortId}%`}`)
  if (!question) return telegram.sendMessage(bot.token, chatId, 'I could not find that question any more.')
  const answered = await answerQuestion(db, question.id, answer.slice(0, 2000), {
    id: teammate.id,
    name: teammate.name,
  })
  if (!answered) return telegram.sendMessage(bot.token, chatId, 'Someone already answered that one. Thanks!')
  await boss.send(QUEUES.ownerAnswer, { questionId: question.id } satisfies OwnerAnswerJob, { retryLimit: 2 })
  await telegram.sendMessage(bot.token, chatId, '👍 Thanks, I’ll pass that on to the customer.')
}

/** Buttons on alerts, e.g. "Confirm order". Checked against the teammate's role in the shop. */
async function button(db: Db, boss: PgBoss, bot: Bot, update: NonNullable<TelegramUpdate['callback_query']>) {
  const chatId = String(update.message?.chat.id ?? update.from.id)
  const teammate = await linkedTeammate(db, chatId)
  const [action, id] = (update.data ?? '').split(':')
  if (!teammate || !id) return telegram.answerCallback(bot.token, update.id, 'Not allowed')
  if (action === 'approve' || action === 'reject') {
    if (!defineAbilityFor({ id: teammate.id, role: teammate.role }).can('update', 'Conversation')) {
      return telegram.answerCallback(bot.token, update.id, 'Your role cannot do that')
    }
    try {
      const done = await decideApproval(
        db,
        boss,
        id,
        { id: teammate.id, name: teammate.name },
        { approve: action === 'approve' },
      )
      await telegram.answerCallback(bot.token, update.id, done)
      if (update.message) {
        await telegram.editMessage(
          bot.token,
          chatId,
          update.message.message_id,
          `${action === 'approve' ? '✅' : '🗑'} ${escapeTelegram(done)} by ${escapeTelegram(teammate.name)}.`,
        )
      }
    } catch (err) {
      await telegram.answerCallback(
        bot.token,
        update.id,
        err instanceof ApprovalError ? err.message : 'Could not do that',
      )
    }
    return
  }
  if (action === 'confirm') {
    if (!defineAbilityFor({ id: teammate.id, role: teammate.role }).can('update', 'Order')) {
      return telegram.answerCallback(bot.token, update.id, 'Your role cannot confirm orders')
    }
    try {
      const confirmed = await confirmOrder(db, id, { id: teammate.id, name: teammate.name })
      const order = confirmed ? await getOrder(db, confirmed) : undefined
      await telegram.answerCallback(bot.token, update.id, order ? 'Confirmed' : 'Already handled')
      if (update.message) {
        await telegram.editMessage(
          bot.token,
          chatId,
          update.message.message_id,
          order
            ? `✅ Order #${order.number} confirmed by ${escapeTelegram(teammate.name)}.`
            : 'This order was already handled.',
        )
      }
    } catch (err) {
      await telegram.answerCallback(bot.token, update.id, err instanceof OrderError ? err.message : 'Could not confirm')
    }
  }
}

async function handle(db: Db, boss: PgBoss, bot: Bot, update: TelegramUpdate) {
  if (update.callback_query) return button(db, boss, bot, update.callback_query)
  const message = update.message
  // Private chats only: the bot is a one-to-one line, not a group member.
  if (!message?.text || message.chat.type !== 'private') return
  const chatId = String(message.chat.id)
  // A Reply to a question the AI asked: that is the answer.
  const asked = message.reply_to_message?.text?.match(QUESTION_TAG)
  if (asked?.[1]) return answerOnTelegram(db, boss, bot, chatId, asked[1], message.text)
  const start = message.text.match(/^\/start(?:\s+(\S+))?/)
  if (start) {
    if (start[1]) return linkChat(db, bot, chatId, start[1], message.from?.first_name ?? message.from?.username ?? '')
    return answer(db, boss, bot, chatId, 'Hi')
  }
  return answer(db, boss, bot, chatId, message.text.slice(0, 4000))
}

/** Reads new updates for every shop's bot. A bad token is reported once in the log and skipped. */
export async function pollTelegramOnce(db: Db, boss: PgBoss) {
  const bots = await db.select().from(telegramBots)
  for (const row of bots) {
    await inShop(row.shopId, async () => {
      const bot: Bot = { ...row, token: decryptSecret(row.tokenEncrypted) }
      let updates: TelegramUpdate[]
      try {
        updates = await telegram.getUpdates(bot.token, row.updateOffset)
      } catch (err) {
        if (err instanceof TelegramError) console.warn(`[telegram] @${row.username}: ${err.message}`)
        return
      }
      for (const update of updates) {
        // Saved first: one bad update must not be retried forever.
        await db
          .update(telegramBots)
          .set({ updateOffset: update.update_id + 1 })
          .where(eq(telegramBots.shopId, row.shopId))
        await handle(db, boss, bot, update).catch((err) => console.error('[telegram] update failed', err))
      }
      await sendDigestIfDue(db, bot).catch((err) => console.error('[telegram] digest failed', err))
    })
  }
}

// --- Daily digest --------------------------------------------------------------------------------

const localDate = (timezone: string, at = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
const localClock = (timezone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    new Date(),
  )

/** Yesterday in numbers, and what needs someone today. Plain facts from the database, no AI. */
export async function buildDigest(db: Db) {
  const shop = await getWorkspace(db)
  const q = async <T>(query: ReturnType<typeof sql>) =>
    (await db.execute<T & Record<string, unknown>>(query)).rows[0] as T
  const day = sql`now() - interval '24 hours'`
  const chats = await q<{ chats: number; ai_alone: number }>(sql`
    select count(distinct m.conversation_id)::int as chats,
      count(distinct m.conversation_id) filter (where not exists (select 1 from messages r where r.conversation_id = m.conversation_id
        and r.sender_type = 'user' and not r.is_private and r.created_at > ${day}))::int as ai_alone
    from messages m where m.direction = 'inbound' and m.created_at > ${day}`)
  const orders = await q<{ placed: number; sales: number; paid: number; pending: number }>(sql`
    select (count(*) filter (where created_at > ${day}))::int as placed,
      coalesce(sum(total) filter (where created_at > ${day} and status <> 'cancelled'), 0)::float as sales,
      coalesce(sum(total) filter (where paid_at > ${day}), 0)::float as paid,
      (count(*) filter (where status = 'pending'))::int as pending
    from orders`)
  const waiting = await q<{ n: number }>(sql`
    select count(*)::int as n from conversations c where c.status <> 'resolved' and (select m.direction from messages m
      where m.conversation_id = c.id and m.sender_type <> 'system' and not m.is_private order by m.created_at desc limit 1) = 'inbound'`)
  const goals = await q<{ active: number; reached: number; stuck: number }>(sql`
    select (count(*) filter (where status = 'active'))::int as active,
      (count(*) filter (where status = 'done' and completed_at > ${day}))::int as reached,
      (count(*) filter (where status = 'failed' and completed_at > ${day}))::int as stuck
    from goals`)
  const low = (
    await db.execute<{ name: string; stock: number }>(sql`
      select p.name || case when v.label = 'Default' then '' else ' (' || v.label || ')' end as name, v.stock
      from product_variants v join products p on p.id = v.product_id
      where p.active and v.stock <= 2 order by v.stock, p.name limit 5`)
  ).rows
  const money = (n: number) => formatMoney(n, shop.currency)
  const base = publicUrl().replace(/\/$/, '')
  const lines = [
    `☀️ <b>${escapeTelegram(shop.name)}</b>: the last 24 hours`,
    '',
    `💬 ${chats.chats} ${chats.chats === 1 ? 'chat' : 'chats'}, ${chats.ai_alone} answered by the AI alone`,
    `🛍 ${orders.placed} ${orders.placed === 1 ? 'order' : 'orders'} · ${money(orders.sales)}${orders.paid ? ` · ${money(orders.paid)} paid online` : ''}`,
    `🎯 AI goals: ${goals.reached} reached, ${goals.active} in progress${goals.stuck ? `, ${goals.stuck} need you` : ''}`,
  ]
  const todo = [
    orders.pending
      ? `<a href="${base}/orders?status=pending">${orders.pending} ${orders.pending === 1 ? 'order' : 'orders'} awaiting approval</a>`
      : '',
    waiting.n
      ? `<a href="${base}/inbox">${waiting.n} ${waiting.n === 1 ? 'chat' : 'chats'} waiting for a reply</a>`
      : '',
    goals.stuck
      ? `<a href="${base}/autopilot">${goals.stuck} AI ${goals.stuck === 1 ? 'goal needs' : 'goals need'} a teammate</a>`
      : '',
    low.length ? `Low stock: ${low.map((l) => `${escapeTelegram(l.name)} (${l.stock})`).join(', ')}` : '',
  ].filter(Boolean)
  if (todo.length) lines.push('', '<b>Needs you</b>', ...todo.map((t) => `• ${t}`))
  const [round] = await db
    .select({ report: opsRounds.report })
    .from(opsRounds)
    .where(and(eq(opsRounds.ranOn, shopDate(shop.timezone)), eq(opsRounds.status, 'done')))
  if (round?.report) lines.push('', '<b>My morning round</b>', escapeTelegram(round.report))
  else lines.push('', 'Nothing needs you right now. 🙌')
  lines.push('', 'Reply here to ask me anything.')
  return lines.join('\n')
}

async function sendDigestIfDue(db: Db, bot: Bot) {
  if (!bot.digestTime) return
  const { timezone } = await getWorkspace(db)
  const today = localDate(timezone)
  if (bot.lastDigestOn === today || localClock(timezone) < bot.digestTime) return
  // Claimed first, so a slow send never goes out twice.
  const [claimed] = await db
    .update(telegramBots)
    .set({ lastDigestOn: today })
    .where(and(eq(telegramBots.shopId, bot.shopId), sql`${telegramBots.lastDigestOn} is distinct from ${today}`))
    .returning()
  if (!claimed) return
  const links = await db
    .select({ chatId: telegramLinks.chatId })
    .from(telegramLinks)
    .where(sql`${telegramLinks.chatId} is not null`)
  if (links.length === 0) return
  const digest = await buildDigest(db)
  for (const { chatId } of links) {
    if (chatId)
      await telegram
        .sendMessage(bot.token, chatId, digest)
        .catch((err) => console.warn('[telegram] digest', err.message))
  }
}

export function startTelegram(db: Db, boss: PgBoss) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await pollTelegramOnce(db, boss).catch((err) => console.error('[telegram] poll failed', err))
    running = false
  }, POLL_MS)
  return () => clearInterval(timer)
}
