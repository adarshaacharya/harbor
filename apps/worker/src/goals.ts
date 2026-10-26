import { chatHistory, generateReply } from '@omni/ai'
import {
  addGoalEvent,
  and,
  conversations,
  type Db,
  endGoal,
  eq,
  followUps,
  type Goal,
  getAiSettingsCached,
  getAutopilot,
  getWorkspace,
  goalEvents,
  goals,
  gt,
  inboxes,
  inShop,
  messages,
  notifyTeam,
  sql,
  startGoal,
} from '@omni/db'
import { QUEUES, type SendMessageJob, WINDOWED_CHANNELS } from '@omni/shared'
import type { PgBoss } from 'pg-boss'
import { runDueRounds } from './rounds.ts'

const TICK_MS = 60_000
const HOUR = 3_600_000
/** Goals that are one message: done once it is sent. */
const ONE_MESSAGE: Partial<Record<Goal['kind'], string>> = {
  restock_notice: 'Told the customer it is back',
  win_back: 'Followed up once',
  after_delivery: 'Asked how it went',
}
/** Hours between goal messages to the same customer. */
const SPACING_HOURS = 6
/** Payment reminders stop this long after the order. */
const PAYMENT_DAYS = 3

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

/** A goal that cannot go on: it ends as failed and the team hears why, in the chat's bell item. */
async function fail(db: Db, goal: Goal, reason: string, aiTraceId?: string | null) {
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

/** Unpaid orders meant to be paid online get a goal to collect the payment, per the shop's autopilot. */
async function startPaymentGoals(db: Db) {
  const { rows } = await db.execute<{
    id: string
    shop_id: string
    number: number
    conversation_id: string
    contact_id: string
    created_at: Date
  }>(sql`
    select o.id, o.shop_id, o.number, o.conversation_id, o.contact_id, o.created_at from orders o
    where o.payment_status = 'unpaid' and o.status in ('pending', 'confirmed') and o.conversation_id is not null
      and o.created_at > now() - make_interval(days => ${PAYMENT_DAYS})
      and coalesce(o.payment_method, '') !~* '(cash|cod|delivery)'
      and exists (select 1 from payment_providers p where p.shop_id = o.shop_id and p.enabled
        -- as enabledProviders: keys saved, or eSewa's public test keys
        and (p.credentials_encrypted is not null or (p.provider = 'esewa' and p.test_mode)))
      and not exists (select 1 from goals g where g.order_id = o.id and g.kind = 'collect_payment')
    limit 50`)
  for (const o of rows) {
    await inShop(o.shop_id, async () => {
      const { collectPayment } = await getAutopilot(db)
      if (!collectPayment.enabled) return
      const created = new Date(o.created_at)
      await startGoal(db, {
        kind: 'collect_payment',
        objective: `Get order #${o.number} paid online`,
        conversationId: o.conversation_id,
        contactId: o.contact_id,
        orderId: o.id,
        nextCheckAt: new Date(Math.max(Date.now(), created.getTime() + collectPayment.firstAfterHours * HOUR)),
        maxAttempts: collectPayment.maxReminders,
        gapHours: collectPayment.gapHours,
        deadlineAt: new Date(created.getTime() + PAYMENT_DAYS * 86_400_000),
        createdBy: 'system',
      })
    })
  }
}

const COD = sql`coalesce(o.payment_method, '') ~* '(cash|cod|delivery)'`

/** Cash-on-delivery checks, quiet-lead nudges and after-delivery messages, per the shop's autopilot. */
async function startOutreachGoals(db: Db) {
  // Confirmed cash-on-delivery orders not yet sent out.
  const { rows: cod } = await db.execute<{
    id: string
    shop_id: string
    number: number
    conversation_id: string
    contact_id: string
  }>(sql`
    select o.id, o.shop_id, o.number, o.conversation_id, o.contact_id from orders o
    where o.status = 'confirmed' and o.payment_status = 'unpaid' and ${COD} and o.conversation_id is not null
      and o.confirmed_at > now() - interval '2 days'
      and not exists (select 1 from goals g where g.order_id = o.id and g.kind = 'confirm_cod')
    limit 50`)
  for (const o of cod) {
    await inShop(o.shop_id, async () => {
      if (!(await getAutopilot(db)).codCheck.enabled) return
      await startGoal(db, {
        kind: 'confirm_cod',
        objective: `Confirm the delivery details for cash-on-delivery order #${o.number} (address, phone, a good time) before it is sent`,
        conversationId: o.conversation_id,
        contactId: o.contact_id,
        orderId: o.id,
        nextCheckAt: new Date(Date.now() + 10 * 60_000),
        maxAttempts: 2,
        gapHours: 6,
        deadlineAt: new Date(Date.now() + 2 * 86_400_000),
        createdBy: 'system',
      })
    })
  }

  // Fulfilled orders, a few days on.
  const { rows: delivered } = await db.execute<{
    id: string
    shop_id: string
    number: number
    conversation_id: string
    contact_id: string
    fulfilled_at: Date
  }>(sql`
    select o.id, o.shop_id, o.number, o.conversation_id, o.contact_id, o.fulfilled_at from orders o
    where o.status = 'fulfilled' and o.conversation_id is not null and o.fulfilled_at > now() - interval '30 days'
      and not exists (select 1 from goals g where g.order_id = o.id and g.kind = 'after_delivery')
    limit 50`)
  for (const o of delivered) {
    await inShop(o.shop_id, async () => {
      const { afterDelivery } = await getAutopilot(db)
      if (!afterDelivery.enabled) return
      const due = new Date(new Date(o.fulfilled_at).getTime() + afterDelivery.afterDays * 86_400_000)
      // Only orders fulfilled after the rule was on, roughly: not a backlog of old orders.
      if (due.getTime() < Date.now() - 86_400_000) return
      await startGoal(db, {
        kind: 'after_delivery',
        objective: `Ask how order #${o.number} went, invite a review or photo, and mention anything that goes with it`,
        conversationId: o.conversation_id,
        contactId: o.contact_id,
        orderId: o.id,
        nextCheckAt: due,
        maxAttempts: 1,
        deadlineAt: new Date(due.getTime() + 3 * 86_400_000),
        createdBy: 'system',
      })
    })
  }

  // Quiet leads: chatted, never ordered, the business spoke last, and no nudge in the last 30 days.
  const { rows: leads } = await db.execute<{
    id: string
    shop_id: string
    contact_id: string
    silent_hours: number
  }>(sql`
    select c.id, c.shop_id, c.contact_id,
      extract(epoch from now() - (select max(m.created_at) from messages m
        where m.conversation_id = c.id and m.direction = 'inbound')) / 3600 as silent_hours
    from conversations c join contacts ct on ct.id = c.contact_id
    where c.status <> 'resolved' and c.ai_enabled and ct.opted_out_at is null
      and c.last_message_at > now() - interval '3 days'
      and (select count(*) from messages m where m.conversation_id = c.id and m.direction = 'inbound') >= 2
      and (select m.direction from messages m where m.conversation_id = c.id and m.sender_type <> 'system'
        and not m.is_private order by m.created_at desc limit 1) = 'outbound'
      and not exists (select 1 from orders o where o.contact_id = c.contact_id)
      and not exists (select 1 from goals g where g.conversation_id = c.id
        and (g.status = 'active' or (g.kind = 'win_back' and g.created_at > now() - interval '30 days')))
      and not exists (select 1 from follow_ups f where f.conversation_id = c.id and f.created_at > now() - interval '3 days')
    limit 50`)
  for (const lead of leads) {
    await inShop(lead.shop_id, async () => {
      const { winBack } = await getAutopilot(db)
      if (!winBack.enabled || lead.silent_hours < winBack.silentHours) return
      await startGoal(db, {
        kind: 'win_back',
        objective:
          'Gently follow up on what the customer was interested in, once, and help them decide (or give up if they were not shopping)',
        conversationId: lead.id,
        contactId: lead.contact_id,
        nextCheckAt: new Date(),
        maxAttempts: 1,
        deadlineAt: new Date(Date.now() + 2 * 86_400_000),
        createdBy: 'system',
      })
    })
  }
}

/** Ends goals the shop itself settled (paid, cancelled), wakes restock goals, and fails overdue ones. */
async function settleByState(db: Db) {
  const { rows: settled } = await db.execute<{ id: string; shop_id: string; paid: boolean }>(sql`
    select g.id, g.shop_id, o.payment_status = 'paid' as paid from goals g join orders o on o.id = g.order_id
    where g.status = 'active' and g.kind = 'collect_payment' and (o.payment_status = 'paid' or o.status = 'cancelled')`)
  for (const g of settled) {
    await inShop(g.shop_id, () =>
      endGoal(db, g.id, g.paid ? 'done' : 'cancelled', g.paid ? 'Paid' : 'The order was cancelled'),
    )
  }
  const { rows: codSettled } = await db.execute<{ id: string; shop_id: string; status: string }>(sql`
    select g.id, g.shop_id, o.status from goals g join orders o on o.id = g.order_id
    where g.status = 'active' and g.kind = 'confirm_cod' and (o.status in ('fulfilled', 'cancelled') or o.payment_status = 'paid')`)
  for (const g of codSettled) {
    await inShop(g.shop_id, () =>
      endGoal(
        db,
        g.id,
        g.status === 'cancelled' ? 'cancelled' : 'done',
        g.status === 'cancelled' ? 'The order was cancelled' : 'The order went out',
      ),
    )
  }
  // A lead who writes back is a conversation again; the sales AI takes it from there.
  const { rows: replied } = await db.execute<{ id: string; shop_id: string }>(sql`
    select g.id, g.shop_id from goals g where g.status = 'active' and g.kind = 'win_back'
      and exists (select 1 from messages m where m.conversation_id = g.conversation_id
        and m.direction = 'inbound' and m.created_at > g.created_at)`)
  for (const g of replied) await inShop(g.shop_id, () => endGoal(db, g.id, 'done', 'The customer wrote back'))
  // Back in stock: the goal is due now.
  await db.execute(sql`
    update goals g set next_check_at = now() from product_variants v
    where g.variant_id = v.id and g.status = 'active' and g.kind = 'restock_notice'
      and g.next_check_at is null and v.stock > 0`)
  const { rows: overdue } = await db.execute<{ id: string; shop_id: string }>(sql`
    select id, shop_id from goals where status = 'active' and deadline_at < now()`)
  for (const g of overdue) {
    await inShop(g.shop_id, async () => {
      const [goal] = await db.select().from(goals).where(eq(goals.id, g.id))
      if (goal)
        await fail(db, goal, goal.kind === 'restock_notice' ? 'It did not come back in time' : 'Ran out of time')
    })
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
  const quiet = quietUntil(workspace.timezone, (await getAutopilot(db)).quietHours)
  if (quiet) return later(quiet)

  // A teammate took over (or the AI is off): the goal waits for them.
  if (!conversation.aiEnabled || !row.inboxAi || !(await getAiSettingsCached(db)).enabled) {
    await addGoalEvent(db, goal.id, 'waiting', 'AI is off in this chat, so a teammate is handling it')
    return later(new Date(Date.now() + goal.gapHours * HOUR))
  }
  const windowed = WINDOWED_CHANNELS.includes(channel)
  if (windowed && conversation.windowExpiresAt && conversation.windowExpiresAt < new Date()) {
    return fail(
      db,
      goal,
      "Meta's 24-hour window closed, so the AI cannot message them. A teammate can send a template.",
    )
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

  const history = [
    ...(await chatHistory(db, conversation.id)),
    {
      role: 'user' as const,
      content: `[Goal check: "${goal.objective}". ${goal.attempts ? `You have sent ${goal.attempts} message(s) for it.` : 'No message for it yet.'} Decide the next step.]`,
    },
  ]
  const result = await generateReply({
    conversationId: conversation.id,
    contactId: conversation.contactId,
    channel,
    history,
    goal: {
      id: goal.id,
      objective: goal.objective,
      kind: goal.kind,
      attempt: goal.attempts + 1,
      maxAttempts: goal.maxAttempts,
    },
  })
  const decision = result.goalDecision
  if (decision?.type === 'done')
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
  const [sent] = await db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      direction: 'outbound',
      senderType: 'ai',
      content: text,
      attachments: result.photos.map((url) => ({ type: 'image', url })),
      status: 'pending',
      aiTraceId: result.traceId ?? null,
    })
    .returning({ id: messages.id })
  if (!sent) return
  await db.update(conversations).set({ lastMessageAt: new Date() }).where(eq(conversations.id, conversation.id))
  await boss.send(QUEUES.sendMessage, { messageId: sent.id } satisfies SendMessageJob, { retryLimit: 3 })
  await addGoalEvent(db, goal.id, 'messaged', text.slice(0, 280), { messageId: sent.id, aiTraceId: result.traceId })

  // A restock alert is one message; other goals check again after the gap, inside the messaging window.
  if (ONE_MESSAGE[goal.kind]) return void (await endGoal(db, goal.id, 'done', ONE_MESSAGE[goal.kind] as string))
  let next = new Date(Date.now() + goal.gapHours * HOUR)
  const closes = windowed ? conversation.windowExpiresAt : null
  if (closes && closes.getTime() - 15 * 60_000 > Date.now() + HOUR && next > closes) {
    next = new Date(closes.getTime() - 15 * 60_000)
  }
  await db
    .update(goals)
    .set({ attempts: goal.attempts + 1, nextCheckAt: next })
    .where(eq(goals.id, goal.id))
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
      if (!goal || goal.status !== 'active') return
      try {
        await runGoalStep(db, boss, goal)
      } catch (err) {
        const note = err instanceof Error ? err.message.slice(0, 200) : 'failed'
        console.error('[goals]', note)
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
  await runDueRounds(db)
  await startPaymentGoals(db)
  await startOutreachGoals(db)
  await settleByState(db)
  await runDueGoals(db, boss)
}

/** The autopilot heartbeat. Runs never overlap. */
export function startGoals(db: Db, boss: PgBoss) {
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    await tickGoals(db, boss).catch((err) => console.error('[goals] tick failed', err))
    running = false
  }, TICK_MS)
  return () => clearInterval(timer)
}
