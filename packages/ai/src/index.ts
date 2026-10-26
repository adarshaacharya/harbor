import { Mastra } from '@mastra/core'
import { RequestContext } from '@mastra/core/request-context'
import { PostgresStore } from '@mastra/pg'
import { salesAgent } from './agents/sales-agent.ts'
import type { AgentContext, ReplyPhotos } from './tools.ts'

let instance: Mastra | undefined

/** Mastra instance with storage in the `mastra` Postgres schema, beside the app's own tables. */
export function getMastra(): Mastra {
  if (!instance) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) throw new Error('DATABASE_URL is not set')
    instance = new Mastra({
      agents: { salesAgent },
      storage: new PostgresStore({ id: 'mastra-storage', connectionString, schemaName: 'mastra' }),
    })
  }
  return instance
}

/** One turn of the chat as the model sees it: the customer is the user, the business (AI or staff) the assistant. */
export type ChatTurn = { role: 'user'; content: string } | { role: 'assistant'; content: string }

export type ReplyInput = AgentContext & { history: ChatTurn[] }

/**
 * Runs the sales agent on the latest customer message.
 * History comes from our messages table rather than Mastra memory, so replies a teammate sent and
 * messages that arrived while the AI was off are part of what the AI sees.
 */
export async function generateReply({ conversationId, contactId, history }: ReplyInput) {
  const agent = getMastra().getAgentById('sales-agent')
  const requestContext = new RequestContext<AgentContext & { photos: ReplyPhotos }>()
  requestContext.set('conversationId', conversationId)
  requestContext.set('contactId', contactId)
  const photos: ReplyPhotos = []
  requestContext.set('photos', photos)

  const result = await agent.generate(history, { requestContext })
  // result.text joins every step's text (narration before a tool call, earlier drafts). The customer
  // should get only the final answer: the last step that produced text.
  const finalText = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return { text: finalText ?? result.text.trim(), photos }
}
