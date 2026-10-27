import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import type { MastraModelConfig } from '@mastra/core/llm'
import { RequestContext } from '@mastra/core/request-context'
import { MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { PostgresStore } from '@mastra/pg'
import { getDb } from '@omni/db'
import type { Channel } from '@omni/shared'
import { learningAgent } from './agents/learning-agent.ts'
import { opsAgent } from './agents/ops-agent.ts'
import { salesAgent } from './agents/sales-agent.ts'
import { type AssistantContext, shopAssistant } from './agents/shop-assistant.ts'

// Turns agent streams into the AI SDK UI stream for the browser's chat (useChat).
export { toAISdkStream } from '@mastra/ai-sdk'
export { runLearningRound } from './agents/learning-agent.ts'
export { runTodaysRound } from './agents/ops-agent.ts'
export { resolveModel } from './agents/sales-agent.ts'
export { ApprovalError, decideApproval } from './approvals.ts'
export {
  REWRITE_MODES,
  type RewriteMode,
  rememberChat,
  rewriteDraft,
  suggestReply,
  summarizeChat,
} from './copilot.ts'
export { callTool } from './custom-tools.ts'
export { type Embedder, embedderFor, embedQuery, embedWith, testEmbedder } from './embeddings.ts'
export type { GoalDecision, GoalStep } from './goal-tools.ts'
export { chatHistory } from './history.ts'
export { explainTrace } from './inspect.ts'
export { type McpCaller, runAsMcpCaller, shopMcpServer } from './mcp.ts'
export { assertPublicUrl, UnsafeUrlError } from './net.ts'
export { transcribe, transcribeWith } from './transcribe.ts'

import type { GoalDecision, GoalStep } from './goal-tools.ts'
import { recordPlaybookRuns } from './playbooks.ts'
import type { AgentContext, ReplyPhotos } from './tools.ts'

let instance: Mastra | undefined

/** Mastra instance with storage in the `mastra` Postgres schema, beside the app's own tables. */
export function getMastra(): Mastra {
  if (!instance) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) throw new Error('DATABASE_URL is not set')
    instance = new Mastra({
      agents: { salesAgent, shopAssistant: shopAssistant(), opsAgent, learningAgent },
      storage: new PostgresStore({ id: 'mastra-storage', connectionString, schemaName: 'mastra' }),
      // Every AI run is traced into the same Postgres (mastra schema) for the "Why?" inspector.
      // Only the storage exporter: nothing leaves the server. Secrets in span data are redacted.
      observability: new Observability({
        configs: {
          default: {
            serviceName: 'omni-ai',
            exporters: [new MastraStorageExporter()],
            spanOutputProcessors: [new SensitiveDataFilter()],
            requestContextKeys: ['conversationId', 'contactId', 'channel', 'userId'],
          },
        },
      }),
    })
  }
  return instance
}

/** One turn of the chat as the model sees it: the customer is the user, the business (AI or staff) the assistant. */
export type ChatTurn = { role: 'user'; content: string } | { role: 'assistant'; content: string }

export type ReplyInput = AgentContext & {
  channel?: Channel
  history: ChatTurn[]
  /** Set for a scheduled nudge: what the AI planned to follow up about. */
  followUp?: string
  /** Set for a goal step: the goal the AI works on (see goal-tools.ts). */
  goal?: GoalStep
  /** Set when passing on a teammate's answer to a question the AI asked. */
  ownerAnswer?: { question: string; answer: string }
}

/**
 * Runs the sales agent on the latest customer message.
 * History comes from our messages table rather than Mastra memory, so replies a teammate sent and
 * messages that arrived while the AI was off are part of what the AI sees.
 */
export async function generateReply({
  conversationId,
  contactId,
  channel,
  history,
  followUp,
  goal,
  ownerAnswer,
}: ReplyInput) {
  const agent = getMastra().getAgentById('sales-agent')
  const requestContext = new RequestContext<
    AgentContext & {
      channel?: Channel
      followUp?: string
      photos: ReplyPhotos
      goal?: GoalStep
      goalDecision?: GoalDecision
      chatGoals?: unknown
      ownerAnswer?: { question: string; answer: string }
    }
  >()
  requestContext.set('conversationId', conversationId)
  requestContext.set('contactId', contactId)
  if (channel) requestContext.set('channel', channel)
  if (followUp) requestContext.set('followUp', followUp)
  if (goal) requestContext.set('goal', goal)
  if (ownerAnswer) requestContext.set('ownerAnswer', ownerAnswer)
  const photos: ReplyPhotos = []
  requestContext.set('photos', photos)

  const result = await agent.generate(history, { requestContext })
  await recordPlaybookRuns(getDb(), conversationId, result.steps)
  // result.text joins every step's text (narration before a tool call, earlier drafts). The customer
  // should get only the final answer: the last step that produced text.
  const finalText = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return {
    text: finalText ?? result.text.trim(),
    photos,
    traceId: result.traceId,
    goalDecision: requestContext.get('goalDecision'),
  }
}

/** Sends one tiny prompt to check a provider, model and key before saving them. */
export async function testModel(model: MastraModelConfig) {
  const agent = new Agent({
    id: 'model-check',
    name: 'Model check',
    instructions: 'Reply with the single word OK.',
    model,
  })
  const result = await agent.generate('Say OK')
  return result.text.trim().slice(0, 100)
}

export type CommentContext = {
  text: string
  customerName?: string
  /** The product the post is about, when the rule links one. */
  product?: { name: string; price: string; inStock: boolean; description?: string | null }
}

/**
 * Writes the one private message allowed in answer to a public comment. Runs without side effects:
 * tools that would change data only report back, as in the playground.
 */
export async function commentReply(comment: CommentContext) {
  const agent = getMastra().getAgentById('sales-agent')
  const requestContext = new RequestContext<{ test: boolean; photos: ReplyPhotos; comment: CommentContext }>()
  requestContext.set('test', true)
  requestContext.set('photos', [])
  requestContext.set('comment', comment)
  const result = await agent.generate([{ role: 'user', content: comment.text || '(no text)' }], { requestContext })
  const text = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return (text ?? result.text).trim()
}

export type AssistantTurn = ChatTurn

/** One turn of the owner assistant, run as the signed-in teammate. */
export async function askShopAssistant(history: AssistantTurn[], who: AssistantContext) {
  const requestContext = new RequestContext<AssistantContext>()
  requestContext.set('userId', who.userId)
  requestContext.set('userName', who.userName)
  requestContext.set('role', who.role)
  requestContext.set('queue', who.queue)
  const result = await getMastra().getAgentById('shop-assistant').generate(history, { requestContext, maxSteps: 8 })
  const text = result.steps
    .map((s) => s.text?.trim())
    .filter(Boolean)
    .at(-1)
  const calls = result.steps.flatMap((s) => s.toolCalls.map((c) => c.payload))
  return {
    text: (text ?? result.text).trim(),
    tools: calls.map((c) => c.toolName),
    // A change previewed but not yet confirmed: the app shows Go ahead / Cancel buttons.
    needsConfirmation: calls.some((c) => (c.args as { confirmed?: boolean } | undefined)?.confirmed === false),
  }
}

/** "Ask your shop", streamed: text, thinking and tool calls as they happen (see the /assistant/stream route). */
export async function streamShopAssistant(history: AssistantTurn[], who: AssistantContext) {
  const requestContext = new RequestContext<AssistantContext>()
  requestContext.set('userId', who.userId)
  requestContext.set('userName', who.userName)
  requestContext.set('role', who.role)
  requestContext.set('queue', who.queue)
  return getMastra().getAgentById('shop-assistant').stream(history, { requestContext, maxSteps: 8 })
}

/**
 * The settings playground, streamed. Tools that would change data only report what they would do. Photos the
 * AI picks are filled in as it runs, for the route to send once the stream ends.
 */
export async function streamTestReply(history: ChatTurn[]) {
  const requestContext = new RequestContext<{ test: boolean; photos: ReplyPhotos }>()
  const photos: ReplyPhotos = []
  requestContext.set('test', true)
  requestContext.set('photos', photos)
  const stream = await getMastra().getAgentById('sales-agent').stream(history, { requestContext })
  return { stream, photos }
}
