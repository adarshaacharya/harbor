import { Mastra } from '@mastra/core'
import { RequestContext } from '@mastra/core/request-context'
import { PostgresStore } from '@mastra/pg'
import { salesAgent } from './agents/sales-agent.ts'
import type { AgentContext } from './tools.ts'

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

export type ReplyInput = AgentContext & { text: string }

/**
 * Runs the sales agent on one inbound customer message.
 * Mastra memory thread = our conversation, resource = our contact.
 */
export async function generateReply({ conversationId, contactId, text }: ReplyInput) {
  const agent = getMastra().getAgentById('sales-agent')
  const requestContext = new RequestContext<AgentContext>()
  requestContext.set('conversationId', conversationId)
  requestContext.set('contactId', contactId)

  const result = await agent.generate(text, {
    memory: { thread: conversationId, resource: contactId },
    requestContext,
  })
  // result.text joins every step's text (narration before a tool call, earlier drafts). The customer
  // should get only the final answer: the last step that produced text.
  const finalText = result.steps
    .map((step) => step.text?.trim())
    .filter(Boolean)
    .at(-1)
  return { text: finalText ?? result.text.trim() }
}
