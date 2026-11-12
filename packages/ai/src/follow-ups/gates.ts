import {
  aiLimitCached,
  aiOn,
  and,
  chatOverLimit,
  conversations,
  eq,
  type Goal,
  getAiSettingsCached,
  getDb,
  getWorkspace,
  goalEvents,
  goals,
  gt,
  inboxes,
} from '@omni/db'
import { WINDOWED_CHANNELS } from '@omni/shared'
import { HOUR, later, type Plan } from './plan.ts'

/** Hours between follow-up messages to the same customer, whichever follow-ups they have. */
export const SPACING_HOURS = 6

/** Minutes past local midnight in a time zone. */
function localMinutes(timezone: string, at: Date) {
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

/** When the shop's quiet hours end, or undefined when it is fine to message now. */
export function quietUntil(timezone: string, quiet: { from: string; to: string }, at = new Date()) {
  const now = localMinutes(timezone, at)
  const from = toMinutes(quiet.from)
  const to = toMinutes(quiet.to)
  const inside = from <= to ? now >= from && now < to : now >= from || now < to
  if (!inside) return undefined
  const wait = (to - now + 24 * 60) % (24 * 60)
  return new Date(at.getTime() + wait * 60_000)
}

/** The chat a follow-up works in, with what the checks need. */
export async function goalChat(goal: Goal) {
  if (!goal.conversationId) return undefined
  const [row] = await getDb()
    .select({ conversation: conversations, channel: inboxes.channel, inboxAi: inboxes.aiEnabled })
    .from(conversations)
    .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
    .where(eq(conversations.id, goal.conversationId))
  return row
}
export type GoalChat = NonNullable<Awaited<ReturnType<typeof goalChat>>>

/** True when the Meta 24-hour window of this chat has closed. */
export const windowClosed = ({ conversation, channel }: GoalChat) =>
  WINDOWED_CHANNELS.includes(channel) &&
  Boolean(conversation.windowExpiresAt && conversation.windowExpiresAt < new Date())

/**
 * The checks code keeps before the AI looks at a follow-up: the chat still exists, messages left, quiet hours, AI
 * switched on and within its limits, the messaging window, and spacing between messages to one customer.
 */
export async function checkGoal(goal: Goal): Promise<Plan> {
  const chat = await goalChat(goal)
  if (!chat) return { type: 'end', status: 'cancelled', outcome: 'The chat no longer exists' }
  if (goal.attempts >= goal.maxAttempts) {
    const messages = goal.attempts === 1 ? 'message' : 'messages'
    return { type: 'end', status: 'failed', outcome: `No result after ${goal.attempts} ${messages}` }
  }
  const db = getDb()
  const workspace = await getWorkspace(db)
  const quiet = quietUntil(workspace.timezone, workspace.quietHours)
  if (quiet) return { type: 'later', at: quiet.toISOString() }

  const gap = goal.gapHours * HOUR
  // A teammate took over (or the AI is off): the follow-up waits for them.
  if (!chat.conversation.aiEnabled || !chat.inboxAi || !aiOn(await getAiSettingsCached(db))) {
    return later(gap, 'AI is off in this chat, so a teammate is handling it')
  }
  if ((await aiLimitCached(db)).paused) return later(gap, 'Paused: the shop reached its monthly AI limit')
  if (await chatOverLimit(db, chat.conversation.id)) {
    return later(24 * HOUR, 'Paused: this chat used its AI budget for today')
  }
  const since = new Date().toISOString()
  if (windowClosed(chat)) return { type: 'template', since }

  const [recent] = await db
    .select({ at: goalEvents.createdAt })
    .from(goalEvents)
    .innerJoin(goals, eq(goals.id, goalEvents.goalId))
    .where(
      and(
        eq(goals.conversationId, chat.conversation.id),
        eq(goalEvents.kind, 'messaged'),
        gt(goalEvents.createdAt, new Date(Date.now() - SPACING_HOURS * HOUR)),
      ),
    )
    .limit(1)
  if (recent) return { type: 'later', at: new Date(recent.at.getTime() + SPACING_HOURS * HOUR).toISOString() }
  return { type: 'nudge', since }
}

/**
 * Whether this turn already reached the customer: a restart re-runs the step that messages, and what was sent (or
 * held as a draft) before the restart must not go out twice.
 */
export async function sentThisTurn(goalId: string, since: string) {
  const [event] = await getDb()
    .select({ id: goalEvents.id })
    .from(goalEvents)
    .where(and(eq(goalEvents.goalId, goalId), gt(goalEvents.createdAt, new Date(since))))
    .limit(1)
  return Boolean(event)
}

/**
 * After a message went out: end a follow-up with nothing left to wait for, wait for the stop conditions of one that
 * has them, or look again after the gap (inside the messaging window, so the next message can still be free text).
 */
export function afterMessage(goal: Goal, chat: GoalChat, sent: number): Plan {
  if (sent >= goal.maxAttempts) {
    // A nudge the AI planned is one message; its "replied" stop only calls it off before it goes out.
    if (goal.stopWhen.length > 0 && goal.kind !== 'nudge') return { type: 'later', at: null, sent }
    if (goal.routineId || goal.kind === 'nudge') {
      const outcome = sent === 1 ? 'Sent the message' : `Sent ${sent} messages`
      return { type: 'end', status: 'done', outcome, sent }
    }
  }
  let next = Date.now() + goal.gapHours * HOUR
  const closes = WINDOWED_CHANNELS.includes(chat.channel) ? chat.conversation.windowExpiresAt?.getTime() : undefined
  const lastFree = closes && closes - 15 * 60_000
  if (lastFree && lastFree > Date.now() + HOUR && next > lastFree) next = lastFree
  return { type: 'later', at: new Date(next).toISOString(), sent }
}
