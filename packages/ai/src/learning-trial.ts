import { RequestContext } from '@mastra/core/request-context'
import { and, asc, conversations, eq, getDb, learnings, messages, ne } from '@omni/db'
import type { ApproveLearningBody, LearningTrial } from '@omni/shared'
import { getMastra } from './index.ts'
import type { TrialChange } from './playbooks.ts'
import { type CheckChat, checkChat } from './skill-checks.ts'

type ChatMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string }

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
  const asSkill = item.kind === 'skill' || (item.kind === 'gap' && edited.saveAs === 'skill')
  const trial: TrialChange = {
    kind: asSkill ? 'skill' : 'knowledge',
    name: edited.title,
    trigger: edited.trigger,
    content: edited.content,
    replaces: asSkill ? item.playbookId : item.knowledgeSourceId,
  }
  const chats = await Promise.all(item.conversationIds.slice(0, MAX_CHATS).map((c) => replay(c, trial)))
  return { chats: chats.filter((c) => c !== null) }
}

/** One chat up to the customer's message the AI answered last, replayed with the trial change. */
async function replay(conversationId: string, trial: TrialChange) {
  const [conversation] = await getDb()
    .select({ contactId: conversations.contactId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  if (!conversation) return null
  const rows = await getDb()
    .select({ direction: messages.direction, content: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        ne(messages.senderType, 'system'),
        eq(messages.isPrivate, false),
      ),
    )
    .orderBy(asc(messages.createdAt))
    .limit(60)
  const chat: ChatMessage[] = rows
    .filter((m) => m.content.trim())
    .map(
      (m): ChatMessage =>
        m.direction === 'inbound' ? { role: 'user', content: m.content } : { role: 'assistant', content: m.content },
    )
  // The last customer message that got an answer; with none answered, their last message.
  let cut = chat.findLastIndex((m, i) => m.role === 'user' && chat[i + 1]?.role === 'assistant')
  if (cut < 0) cut = chat.findLastIndex((m) => m.role === 'user')
  const customer = chat[cut]
  if (!customer) return null
  const history = chat.slice(Math.max(0, cut - 19), cut + 1)

  // The real customer and chat, so lookups (their orders, past chats) read what's there; test mode still stops every
  // tool that would send, save or change anything.
  const rc = new RequestContext<{
    test: boolean
    photos: unknown[]
    chat: CheckChat
    trial: TrialChange
    contactId: string
    conversationId: string
  }>()
  rc.set('test', true)
  rc.set('contactId', conversation.contactId)
  rc.set('conversationId', conversationId)
  rc.set('photos', [])
  rc.set('chat', checkChat(history))
  rc.set('trial', trial)
  let after = ''
  try {
    after = (await getMastra().getAgentById('sales-draft').generate(history, { requestContext: rc })).text.trim()
  } catch {
    // The reply checks stopped it: a person would take over.
  }
  return {
    conversationId,
    customer: customer.content,
    before: chat[cut + 1]?.content ?? '',
    after,
  }
}
