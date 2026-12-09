import { eq, getDb, learnings } from '@harbor/db'
import type { ApproveLearningBody, LearningTrial } from '@harbor/shared'
import type { TrialChange } from './playbooks.ts'
import { chatUpTo, replyInTest, toolMocksFromTrace } from './replay.ts'

/** At most this many of a suggestion's chats are replayed: enough to judge it, a few cents per try. */
const MAX_CHATS = 3

/**
 * "Try it" on a suggestion: replays the chats it came from up to the customer's message, with the suggested skill or
 * knowledge in place for that run only, and shows what the AI said then against what it would say now. The sales AI
 * runs in test mode, so nothing is sent, saved or ordered.
 */
export async function tryLearning(id: string, edited: ApproveLearningBody): Promise<LearningTrial> {
  const db = getDb()
  const [item] = await db.select().from(learnings).where(eq(learnings.id, id))
  if (!item) throw new Error('Suggestion not found')
  if (item.kind === 'retire') throw new Error('Turning a skill off has nothing to try')
  const trial = trialOf(item, edited)
  const chats = await Promise.all(item.conversationIds.slice(0, MAX_CHATS).map((c) => replay(c, trial)))
  return { chats: chats.filter((c) => c !== null) }
}

/** A suggestion as edited, as the change a test run puts in place. */
export function trialOf(item: typeof learnings.$inferSelect, edited: ApproveLearningBody): TrialChange {
  const asSkill = item.kind === 'skill' || (item.kind === 'gap' && edited.saveAs === 'skill')
  return {
    kind: asSkill ? 'skill' : 'knowledge',
    name: edited.title,
    trigger: edited.trigger,
    content: edited.content,
    replaces: asSkill ? item.playbookId : item.knowledgeSourceId,
  }
}

/** One chat up to the customer's message the AI answered last, replayed with the trial change. */
async function replay(conversationId: string, trial: TrialChange) {
  const chat = await chatUpTo(conversationId)
  if (!chat) return null
  // What its lookups returned then, so the answer changes only because of the suggestion, not today's orders.
  const toolMocks = await toolMocksFromTrace(chat.beforeTraceId)
  const after = await replyInTest({ turns: chat.turns, contactId: chat.contactId, conversationId, trial, toolMocks })
  return { conversationId, customer: chat.customer, before: chat.before, after }
}
