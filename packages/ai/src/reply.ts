import { codeNote, conversations, customerAgentsFor, eq, getDb, trialChangesFor } from '@harbor/db'
import type { Channel } from '@harbor/shared'
import type { TracingContext } from '@mastra/core/observability'
import { RequestContext } from '@mastra/core/request-context'
import { artifactNote } from './artifacts/tool.ts'
import { latestMessage, syncChat } from './chat-memory.ts'
import type { GoalDecision, GoalStep } from './goal-tools.ts'
import { getMastra } from './index.ts'
import { whileReplying } from './join-reply.ts'
import { recordPlaybookRuns, type TrialChange } from './playbooks.ts'
import type { AgentContext, ReplyCards, ReplyPhotos } from './tools.ts'

export type ReplyInput = AgentContext & {
  channel?: Channel
  /**
   * Background for this run only, never saved to the chat's memory: e.g. that the customer has not replied
   * since the last message, or that a goal is due.
   */
  note?: string
  /** Set for a goal step: the goal the AI works on (see goal-tools.ts). */
  goal?: GoalStep
  /** Set when passing on a teammate's answer to a question the AI asked. */
  ownerAnswer?: { question: string; answer: string }
  /** The workflow step this reply runs in (a follow-up's), so its trace nests under the step. */
  tracingContext?: TracingContext
  /**
   * What started this run (the customer's message, a follow-up's due time, the team's answer): a rerun with the same
   * key doesn't repeat the AI's actions (run-once.ts).
   */
  runKey?: string
  /**
   * A reply to the customer's message: their next messages may join it while it's written (join-reply.ts), and
   * `joined` says which did.
   */
  joinable?: boolean
}

/**
 * Runs the sales agent on the chat. Its memory is a Mastra thread per conversation with Observational Memory,
 * brought up to date from our messages table first, so replies a teammate sent and messages that arrived while
 * the AI was off are part of what it remembers. `memoryMessageId` is the id the reply has in that thread; store
 * the sent message under it so both stores share one id.
 */
export async function generateReply({
  conversationId,
  contactId,
  channel,
  note,
  goal,
  ownerAnswer,
  tracingContext,
  runKey,
  joinable,
}: ReplyInput) {
  const agent = getMastra().getAgentById('sales-agent')
  const memory = await agent.getMemory()
  if (!memory) throw new Error('The sales agent has no memory configured')
  const db = getDb()
  await syncChat(db, memory, conversationId, contactId)
  const agentKey = await owner(conversationId)

  const requestContext = new RequestContext<
    AgentContext & {
      channel?: Channel
      photos: ReplyPhotos
      cards: ReplyCards
      goal?: GoalStep
      goalDecision?: GoalDecision
      chatGoals?: unknown
      ownerAnswer?: { question: string; answer: string }
      withMemory: boolean
      runKey?: string
      agentKey: string
      trial?: TrialChange
      /** Set by open-artifact: the card that goes out with this reply. */
      artifactRun?: string
    }
  >()
  requestContext.set('agentKey', agentKey)
  // The agent is trying new words on some chats (agent_trials): this chat gets them if it is on the new version.
  const tried = await trialChangesFor(db, agentKey, conversationId, contactId)
  if (tried) requestContext.set('trial', { kind: 'agent', name: agentKey, content: '', ...tried.changes })
  requestContext.set('conversationId', conversationId)
  requestContext.set('contactId', contactId)
  requestContext.set('withMemory', true)
  if (channel) requestContext.set('channel', channel)
  if (goal) requestContext.set('goal', goal)
  if (ownerAnswer) requestContext.set('ownerAnswer', ownerAnswer)
  if (runKey) requestContext.set('runKey', runKey)
  const photos: ReplyPhotos = []
  requestContext.set('photos', photos)
  const cards: ReplyCards = {}
  requestContext.set('cards', cards)

  // The newest message as input: it is already in the thread under the same id, so it is not stored twice.
  const latest = await latestMessage(db, conversationId)
  // A card open or just finished in this chat (artifacts): what the AI must know before it answers.
  // And a one-time code waiting, just checked, or not sent.
  const context = [note, await artifactNote(conversationId), await codeNote(db, conversationId)]
    .filter(Boolean)
    .join('\n')
  const write = () =>
    agent.generate(latest ? [latest] : [], {
      requestContext,
      memory: { thread: conversationId, resource: contactId },
      ...(context ? { context: [{ role: 'user' as const, content: context }] } : {}),
      tracingContext,
    })
  const { result, joined } = joinable
    ? await whileReplying(conversationId, agent, write)
    : { result: await write(), joined: [] as string[] }
  await recordPlaybookRuns(db, conversationId, result.steps)
  // A guardrail stopped the reply after one fix: nothing goes to the customer, the caller hands over.
  if (result.tripwire) {
    return {
      text: '',
      photos: [],
      cards: {},
      traceId: result.traceId,
      blocked: result.tripwire.reason,
      // Stopped for repeating itself rather than for a wrong price or promise.
      stuck: result.tripwire.processorId === 'loop-guard',
      goalDecision: undefined,
      memoryMessageId: undefined,
      agentKey,
      joined,
    }
  }
  // result.text joins every step's text (narration before a tool call, earlier drafts). The customer
  // should get only the final answer: the last step that produced text.
  const finalText = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return {
    text: finalText ?? result.text.trim(),
    photos,
    cards,
    traceId: result.traceId,
    blocked: undefined,
    stuck: false,
    goalDecision: requestContext.get('goalDecision'),
    memoryMessageId: result.response?.uiMessages?.findLast((m) => m.role === 'assistant')?.id,
    agentKey,
    artifactRunId: requestContext.get('artifactRun'),
    joined,
  }
}

/** The customer agent that has the chat, if it may still take this customer's chats; else the sales agent. */
async function owner(conversationId: string) {
  const db = getDb()
  const [chat] = await db
    .select({ agentKey: conversations.agentKey, contactId: conversations.contactId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  const key = chat?.agentKey
  return key && chat && (await customerAgentsFor(db, chat.contactId)).some((a) => a.key === key) ? key : 'sales'
}
