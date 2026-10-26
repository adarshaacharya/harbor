import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import type { MastraModelConfig } from '@mastra/core/llm'
import { RequestContext } from '@mastra/core/request-context'
import { MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { PostgresStore } from '@mastra/pg'
import type { Channel } from '@omni/shared'
import { learningAgent } from './agents/learning-agent.ts'
import { opsAgent } from './agents/ops-agent.ts'
import { salesAgent } from './agents/sales-agent.ts'
import { type AssistantContext, shopAssistant } from './agents/shop-assistant.ts'

export { runLearningRound } from './agents/learning-agent.ts'
export { runTodaysRound } from './agents/ops-agent.ts'
export { resolveModel } from './agents/sales-agent.ts'
export { REWRITE_MODES, type RewriteMode, rewriteDraft, suggestReply, summarizeChat } from './copilot.ts'
export { callTool } from './custom-tools.ts'
export type { GoalDecision, GoalStep } from './goal-tools.ts'
export { chatHistory } from './history.ts'
export { explainTrace } from './inspect.ts'
export { assertPublicUrl, UnsafeUrlError } from './net.ts'
export { transcribe, transcribeWith } from './transcribe.ts'

import type { GoalDecision, GoalStep } from './goal-tools.ts'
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

// Keyed by the names the tools are registered under in the agent's `tools`.
const describeStep: Record<string, (args: Record<string, unknown>) => string> = {
  searchProductsTool: (a) => `Searched products for “${a.query}”`,
  searchKnowledgeTool: (a) => `Looked up “${a.query}” in the knowledge base`,
  sendProductPhotosTool: () => 'Attached product photos',
  updateCustomerProfileTool: (a) => `Would save to the customer profile: ${Object.keys(a).join(', ')}`,
  placeOrderTool: (a) => `Would place an order (${Array.isArray(a.items) ? a.items.length : 0} items, not saved)`,
  checkOrdersTool: () => "Checked the customer's orders (none in a test)",
  addLabelTool: (a) => `Would add the label “${a.label}”`,
  handoverTool: (a) => `Would hand over to a teammate: ${a.reason}`,
  followPlaybookTool: (a) => `Followed playbook “${a.name}”`,
  assignChatTool: (a) => `Would assign the chat to ${a.teammate ?? 'the next online teammate'}`,
  addNoteTool: (a) => `Would leave a team note${a.mention ? ` for ${a.mention}` : ''}: ${a.text}`,
  scheduleFollowUpTool: (a) => `Would follow up in ${a.inHours}h: ${a.reason}`,
  sendPaymentLinkTool: (a) => `Got the payment link for order #${a.orderNumber}`,
}

/**
 * Runs the sales agent on a made-up chat for the settings playground. Tools that change data only
 * report what they would have done, and no customer or order is involved.
 */
export async function testReply(history: ChatTurn[]) {
  const agent = getMastra().getAgentById('sales-agent')
  const requestContext = new RequestContext<{ test: boolean; photos: ReplyPhotos }>()
  const photos: ReplyPhotos = []
  requestContext.set('test', true)
  requestContext.set('photos', photos)
  const result = await agent.generate(history, { requestContext })
  const steps = result.steps.flatMap((step) =>
    step.toolCalls.map((call) => {
      const { toolName, args } = call.payload
      const describe = describeStep[toolName]
      const summary = describe
        ? describe((args ?? {}) as Record<string, unknown>)
        : toolName.startsWith('custom-')
          ? `Called ${toolName.slice(7).replaceAll('-', ' ')} with ${JSON.stringify(args ?? {})}`
          : toolName
      return { tool: toolName, summary }
    }),
  )
  const text = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return { text: text ?? result.text.trim(), photos, steps }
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
