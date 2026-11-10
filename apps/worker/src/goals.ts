import { generateReply, templateValues } from '@omni/ai'
import {
  addGoalEvent,
  aiLimitCached,
  aiOn,
  and,
  chatOverLimit,
  contacts,
  conversations,
  type Db,
  deliverAiMessage,
  endGoal,
  eq,
  followUps,
  type Goal,
  getAiSettingsCached,
  getWorkspace,
  goalEvents,
  goals,
  gt,
  inboxes,
  inShop,
  messages,
  messageTemplates,
  notifyTeam,
  routines,
  sql,
} from '@omni/db'
import { log } from '@omni/log'
import { QUEUES, renderTemplate, type SendMessageJob, templateVariables, WINDOWED_CHANNELS } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

const TICK_MS = 60_000
const HOUR = 3_600_000
/** Hours between goal messages to the same customer. */
const SPACING_HOURS = 6
/** Goals from before routines that were a single message. */
const LEGACY_ONE_MESSAGE: Goal['kind'][] = ['restock_notice', 'win_back', 'after_delivery']

/** Minutes past local midnight in a time zone. */
function localMinutes(timezone: string, at = new Date()) {
  const [h = 0, m = 0] = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(at)
    .split(':')
    .map(Number)
  return h * 60 + m
}
const toMinutes = (clock: string) => {
  const [h = 0, m = 0] = clock.split(':').map(Number)
  return h * 60 + m
}

/** When quiet hours end, or undefined when it is fine to message now. */
function quietUntil(timezone: string, quiet: { from: string; to: string }) {
  const now = localMinutes(timezone)
  const from = toMinutes(quiet.from)
  const to = toMinutes(quiet.to)
  const inside = from <= to ? now >= from && now < to : now >= from || now < to
  if (!inside) return undefined
  const wait = (to - now + 24 * 60) % (24 * 60)
  return new Date(Date.now() + wait * 60_000)
}

/**
 * A goal that cannot go on: it ends as failed and the team hears why, in the chat's bell item. A follow-up whose
 * routine says "never tell me" just ends.
 */
async function fail(db: Db, goal: Goal, reason: string, aiTraceId?: string | null, options: { tell?: boolean } = {}) {
  const [routine] = goal.routineId
    ? await db.select({ notify: routines.notify }).from(routines).where(eq(routines.id, goal.routineId))
    : []
  if (routine?.notify === 'never' && !options.tell) {
    return void (await endGoal(db, goal.id, 'cancelled', reason, { aiTraceId }))
  }
  const ended = await endGoal(db, goal.id, 'failed', reason, { aiTraceId })
  if (ended) {
    await notifyTeam(db, {
      kind: 'goal',
      conversationId: goal.conversationId,
      orderId: goal.orderId,
      actorType: 'ai',
      body: `${goal.objective}: ${reason}`,
    })
  }
}

/**
 * Ends goals whose stop conditions came true (the order was paid, cancelled or went out; the customer wrote back),
 * wakes ones waiting for a restock, and fails overdue ones.
 */
async function settleByState(db: Db) {
  const { rows: byOrder } = await db.execute<{
    id: string
    shop_id: string
    cancelled: boolean
    paid: boolean
    fulfilled: boolean
  }>(sql`
    select g.id, g.shop_id,
      'cancelled' = any(g.stop_when) and o.status = 'cancelled' as cancelled,
      'paid' = any(g.stop_when) and o.payment_status = 'paid' as paid,
      'fulfilled' = any(g.stop_when) and o.status = 'fulfilled' as fulfilled
    from goals g join orders o on o.id = g.order_id
    where g.status = 'active' and (('cancelled' = any(g.stop_when) and o.status = 'cancelled')
      or ('paid' = any(g.stop_when) and o.payment_status = 'paid')
      or ('fulfilled' = any(g.stop_when) and o.status = 'fulfilled'))`)
  for (const g of byOrder) {
    await inShop(g.shop_id, () =>
      g.cancelled
        ? endGoal(db, g.id, 'cancelled', 'The order was cancelled')
        : endGoal(db, g.id, 'done', g.paid ? 'Paid' : 'The order went out'),
    )
  }
  // A customer who writes back is a conversation again; the sales AI takes it from there.
  const { rows: replied } = await db.execute<{ id: string; shop_id: string }>(sql`
    select g.id, g.shop_id from goals g where g.status = 'active' and 'replied' = any(g.stop_when)
      and exists (select 1 from messages m where m.conversation_id = g.conversation_id
        and m.direction = 'inbound' and m.created_at > g.created_at)`)
  for (const g of replied) await inShop(g.shop_id, () => endGoal(db, g.id, 'done', 'The customer wrote back'))
  // Back in stock, or cheaper than when the customer asked: a goal waiting for it is due now.
  await db.execute(sql`
    update goals g set next_check_at = now() from product_variants v
    where g.variant_id = v.id and g.status = 'active' and g.next_check_at is null and g.attempts = 0
      and g.below_price is null and v.stock > 0`)
  await db.execute(sql`
    update goals g set next_check_at = now() from product_variants v
    where g.variant_id = v.id and g.status = 'active' and g.next_check_at is null and g.attempts = 0
      and g.below_price is not null and v.price < g.below_price`)
  const { rows: overdue } = await db.execute<{ id: string; shop_id: string }>(sql`
    select id, shop_id from goals where status = 'active' and deadline_at < now()`)
  for (const g of overdue) {
    await inShop(g.shop_id, async () => {
      const [goal] = await db.select().from(goals).where(eq(goals.id, g.id))
      if (!goal) return
      const waitedForStock = goal.variantId && goal.attempts === 0
      await fail(db, goal, waitedForStock ? 'It did not come back in time' : 'Ran out of time')
    })
  }
}

/**
 * Past Meta's 24-hour window the AI can't write freely. A routine with an approved WhatsApp template sends that,
 * its blanks filled by the AI from what the goal is about; otherwise the team is told even if the routine says
 * "never tell me", because the customer asked for this message and would otherwise never get it.
 */
async function pastWindow(
  db: Db,
  boss: PgBoss,
  goal: Goal,
  conversation: typeof conversations.$inferSelect,
  channel: string,
) {
  const [routine] = goal.routineId
    ? await db.select({ followUp: routines.followUp }).from(routines).where(eq(routines.id, goal.routineId))
    : []
  const templateId = channel === 'whatsapp' ? routine?.followUp?.template : null
  const [template] = templateId
    ? await db
        .select()
        .from(messageTemplates)
        .where(and(eq(messageTemplates.id, templateId), eq(messageTemplates.status, 'APPROVED')))
    : []
  if (!template) {
    return fail(
      db,
      goal,
      channel === 'whatsapp'
        ? 'Over 24 hours since they last wrote, so WhatsApp needs a template. Pick one for this routine on the Routines page, or send one from the chat.'
        : "Meta's 24-hour window closed, so the AI can't message them here. Reply from the chat when they write again.",
      null,
      { tell: true },
    )
  }
  const part = (type: string) => template.components.find((c) => c.type === type)
  const header = part('HEADER')
  const headerBlanks = header && (!header.format || header.format === 'TEXT') ? templateVariables(header.text) : 0
  const bodyBlanks = templateVariables(part('BODY')?.text)
  const [contact] = await db
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, conversation.contactId))
  const params =
    headerBlanks || bodyBlanks
      ? await templateValues({
          template: renderTemplate(template.components, { header: [], body: [] }),
          header: headerBlanks,
          body: bodyBlanks,
          about: goal.objective,
          customer: contact?.name ?? null,
        })
      : { header: [], body: [] }
  const [message] = await db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      direction: 'outbound',
      senderType: 'ai',
      content: renderTemplate(template.components, params),
      template: { name: template.name, language: template.language, params },
      status: 'pending',
    })
    .returning({ id: messages.id })
  if (!message) return
  await boss.send(QUEUES.sendMessage, { messageId: message.id } satisfies SendMessageJob, { retryLimit: 3 })
  await addGoalEvent(db, goal.id, 'messaged', `WhatsApp template “${template.name}”`, { messageId: message.id })
  const sent = goal.attempts + 1
  await db
    .update(goals)
    .set({ attempts: sent, nextCheckAt: new Date(Date.now() + goal.gapHours * HOUR) })
    .where(eq(goals.id, goal.id))
  // A template message is the customer's to answer: like any last message, it ends a one-message routine.
  if (sent >= goal.maxAttempts && goal.stopWhen.length === 0) {
    await endGoal(db, goal.id, 'done', 'Sent the WhatsApp template')
  }
}

/** One step on one goal: checks the limits, then lets the AI message, wait, finish or give up. */
export async function runGoalStep(db: Db, boss: PgBoss, goal: Goal) {
  const [row] = goal.conversationId
    ? await db
        .select({ conversation: conversations, channel: inboxes.channel, inboxAi: inboxes.aiEnabled })
        .from(conversations)
        .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
        .where(eq(conversations.id, goal.conversationId))
    : []
  if (!row) return void (await endGoal(db, goal.id, 'cancelled', 'The chat no longer exists'))
  const { conversation, channel } = row
  if (goal.attempts >= goal.maxAttempts) {
    return fail(db, goal, `No result after ${goal.attempts} ${goal.attempts === 1 ? 'message' : 'messages'}`)
  }

  const later = (at: Date) => db.update(goals).set({ nextCheckAt: at }).where(eq(goals.id, goal.id))
  const workspace = await getWorkspace(db)
  const quiet = quietUntil(workspace.timezone, workspace.quietHours)
  if (quiet) return later(quiet)

  // A teammate took over (or the AI is off): the goal waits for them.
  if (!conversation.aiEnabled || !row.inboxAi || !aiOn(await getAiSettingsCached(db))) {
    await addGoalEvent(db, goal.id, 'waiting', 'AI is off in this chat, so a teammate is handling it')
    return later(new Date(Date.now() + goal.gapHours * HOUR))
  }
  if ((await aiLimitCached(db)).paused) {
    await addGoalEvent(db, goal.id, 'waiting', 'Paused: the shop reached its monthly AI limit')
    return later(new Date(Date.now() + goal.gapHours * HOUR))
  }
  if (await chatOverLimit(db, conversation.id)) {
    await addGoalEvent(db, goal.id, 'waiting', 'Paused: this chat used its AI budget for today')
    return later(new Date(Date.now() + 24 * HOUR))
  }
  const windowed = WINDOWED_CHANNELS.includes(channel)
  if (windowed && conversation.windowExpiresAt && conversation.windowExpiresAt < new Date()) {
    return pastWindow(db, boss, goal, conversation, channel)
  }
  // At most one goal message per customer every few hours, whichever goals they have.
  const [recent] = await db
    .select({ at: goalEvents.createdAt })
    .from(goalEvents)
    .innerJoin(goals, eq(goals.id, goalEvents.goalId))
    .where(
      and(
        eq(goals.conversationId, conversation.id),
        eq(goalEvents.kind, 'messaged'),
        gt(goalEvents.createdAt, new Date(Date.now() - SPACING_HOURS * HOUR)),
      ),
    )
    .limit(1)
  if (recent) return later(new Date(recent.at.getTime() + SPACING_HOURS * HOUR))
  // A follow-up the AI already planned goes first.
  const [planned] = await db
    .select({ dueAt: followUps.dueAt })
    .from(followUps)
    .where(and(eq(followUps.conversationId, conversation.id), eq(followUps.status, 'scheduled')))
  if (planned) return later(new Date(planned.dueAt.getTime() + HOUR))

  const result = await generateReply({
    conversationId: conversation.id,
    contactId: conversation.contactId,
    channel,
    note: `[Goal check: "${goal.objective}". ${goal.attempts ? `You have sent ${goal.attempts} message(s) for it.` : 'No message for it yet.'} Decide the next step.]`,
    goal: {
      id: goal.id,
      objective: goal.objective,
      kind: goal.kind,
      attempt: goal.attempts + 1,
      maxAttempts: goal.maxAttempts,
    },
  })
  const decision = result.goalDecision
  // Done with nothing to say ends it here. Done with a message (a one-time reminder it just wrote, or "thanks for
  // paying") sends the message first, then ends: it used to be dropped while the goal said it was sent.
  if (decision?.type === 'done' && !result.text.trim())
    return void (await endGoal(db, goal.id, 'done', decision.outcome, { aiTraceId: result.traceId }))
  if (decision?.type === 'give_up') return fail(db, goal, decision.reason, result.traceId)
  if (decision?.type === 'wait') {
    await addGoalEvent(db, goal.id, 'waiting', decision.reason, { aiTraceId: result.traceId })
    return later(new Date(Date.now() + decision.hours * HOUR))
  }

  const text = result.text.trim()
  if (!text) {
    await addGoalEvent(db, goal.id, 'note', 'The AI had nothing to send', { aiTraceId: result.traceId })
    return later(new Date(Date.now() + goal.gapHours * HOUR))
  }
  const delivery = await deliverAiMessage(db, boss, {
    kind: 'nudge',
    conversationId: conversation.id,
    text,
    photos: result.photos,
    cards: result.cards,
    traceId: result.traceId,
    goalId: goal.id,
    memoryMessageId: result.memoryMessageId,
  })
  if (delivery.held) {
    await addGoalEvent(db, goal.id, 'waiting', `Draft waiting for a teammate’s OK: ${text.slice(0, 240)}`, {
      aiTraceId: result.traceId,
    })
  } else {
    await addGoalEvent(db, goal.id, 'messaged', text.slice(0, 280), {
      messageId: delivery.messageId,
      aiTraceId: result.traceId,
    })
  }

  const sent = goal.attempts + 1
  if (decision?.type === 'done') {
    await db.update(goals).set({ attempts: sent }).where(eq(goals.id, goal.id))
    return void (await endGoal(db, goal.id, 'done', decision.outcome, { aiTraceId: result.traceId }))
  }
  if (sent >= goal.maxAttempts) {
    // The last message. A follow-up with nothing to wait for is done; one with stop conditions waits for them
    // until its deadline. Goals from teammates check once more, then hand back.
    if (goal.stopWhen.length > 0) {
      return void (await db.update(goals).set({ attempts: sent, nextCheckAt: null }).where(eq(goals.id, goal.id)))
    }
    if (goal.routineId || LEGACY_ONE_MESSAGE.includes(goal.kind)) {
      await db.update(goals).set({ attempts: sent }).where(eq(goals.id, goal.id))
      return void (await endGoal(db, goal.id, 'done', sent === 1 ? 'Sent the message' : `Sent ${sent} messages`))
    }
  }
  // Otherwise check again after the gap, inside the messaging window.
  let next = new Date(Date.now() + goal.gapHours * HOUR)
  const closes = windowed ? conversation.windowExpiresAt : null
  if (closes && closes.getTime() - 15 * 60_000 > Date.now() + HOUR && next > closes) {
    next = new Date(closes.getTime() - 15 * 60_000)
  }
  await db.update(goals).set({ attempts: sent, nextCheckAt: next }).where(eq(goals.id, goal.id))
}

/** Claims due goals (so two workers never run one twice) and runs each in its shop. */
async function runDueGoals(db: Db, boss: PgBoss) {
  const { rows } = await db.execute<{ id: string; shop_id: string }>(sql`
    update goals set next_check_at = null where id in (
      select id from goals where status = 'active' and next_check_at <= now()
      order by next_check_at limit 10 for update skip locked)
    returning id, shop_id`)
  for (const { id, shop_id } of rows) {
    await inShop(shop_id, async () => {
      const [goal] = await db.select().from(goals).where(eq(goals.id, id))
      if (goal?.status !== 'active') return
      try {
        await runGoalStep(db, boss, goal)
      } catch (err) {
        const note = err instanceof Error ? err.message.slice(0, 200) : 'failed'
        log.error('[goals]', note)
        // Try again later rather than losing the goal.
        await addGoalEvent(db, goal.id, 'note', `Step failed, retrying in an hour: ${note}`)
        await db
          .update(goals)
          .set({ nextCheckAt: new Date(Date.now() + HOUR) })
          .where(eq(goals.id, goal.id))
      }
    })
  }
}

export async function tickGoals(db: Db, boss: PgBoss) {
  await settleByState(db)
  await runDueGoals(db, boss)
}

/** The follow-up heartbeat. Runs never overlap. */
export function startGoals(db: Db, boss: PgBoss) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await tickGoals(db, boss).catch((err) => log.error('[goals] tick failed', err))
    running = false
  }, TICK_MS)
  return () => clearInterval(timer)
}
