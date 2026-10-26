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
  goals,
  inboxes,
  inShop,
  messages,
  notifyTeam,
  sql,
  startGoal,
} from '@omni/db'
import { QUEUES, type SendMessageJob, WINDOWED_CHANNELS } from '@omni/shared'
import type { PgBoss } from 'pg-boss'

const TICK_MS = 60_000
const HOUR = 3_600_000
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
  if (goal.kind === 'restock_notice') return void (await endGoal(db, goal.id, 'done', 'Told the customer it is back'))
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
  await startPaymentGoals(db)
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
