import { Agent } from '@mastra/core/agent'
import { RequestContext } from '@mastra/core/request-context'
import { type Db, getAiSettingsCached } from '@omni/db'
import type { Channel } from '@omni/shared'
import { resolveModel } from './agents/sales-agent.ts'
import { chatHistory } from './history.ts'
import { getMastra } from './index.ts'
import type { ReplyPhotos } from './tools.ts'

/** A plain helper agent on the shop's model, without the sales tools. */
async function helper(db: Db, instructions: string) {
  const model = await resolveModel(await getAiSettingsCached(db))
  return new Agent({ id: 'copilot', name: 'Copilot', instructions, model })
}

const transcript = (turns: { role: 'user' | 'assistant'; content: string }[]) =>
  turns.map((t) => `${t.role === 'user' ? 'Customer' : 'Shop'}: ${t.content}`).join('\n')

/** Three short lines a teammate reads instead of the whole chat. */
export async function summarizeChat(db: Db, conversationId: string) {
  const turns = await chatHistory(db, conversationId)
  if (turns.length === 0) return ''
  const agent = await helper(
    db,
    'You summarise customer chats for a shop teammate taking over. Write exactly three short bullet lines starting with "• ": ' +
      'who the customer is and what they want; what has happened so far (products, prices, orders, payment); what the teammate should do next. ' +
      'Plain English, no greetings, under 60 words in total.',
  )
  const result = await agent.generate(transcript(turns))
  return result.text.trim()
}

/**
 * The reply the AI would send next, for a teammate to edit. Runs the sales agent with its knowledge and
 * catalogue, but tools that change anything only report back, as in the playground.
 */
export async function suggestReply(conversationId: string, contactId: string, channel: Channel | undefined, db: Db) {
  const history = await chatHistory(db, conversationId)
  if (history.length === 0) return ''
  const agent = getMastra().getAgentById('sales-agent')
  const requestContext = new RequestContext<{
    test: boolean
    photos: ReplyPhotos
    conversationId: string
    contactId: string
    channel?: Channel
  }>()
  requestContext.set('test', true)
  requestContext.set('photos', [])
  requestContext.set('conversationId', conversationId)
  requestContext.set('contactId', contactId)
  if (channel) requestContext.set('channel', channel)
  const result = await agent.generate(history, { requestContext })
  const text = result.steps
    .map((s) => s.text?.trim())
    .filter(Boolean)
    .at(-1)
  return (text ?? result.text).trim()
}

export const REWRITE_MODES = {
  improve: 'Fix spelling and grammar and make it read naturally. Keep the meaning, tone and language.',
  friendlier: 'Make it warmer and friendlier, like a helpful shop assistant. Keep the meaning and language.',
  shorter: 'Make it shorter and clearer. Keep every fact.',
  formal: 'Make it polite and professional. Keep the meaning and language.',
  english: 'Translate it into natural English.',
  nepali: 'Translate it into natural Nepali in Devanagari script.',
  romanNepali: 'Rewrite it in romanised Nepali (Nepali in Latin letters), the way people text.',
} as const
export type RewriteMode = keyof typeof REWRITE_MODES

/** A teammate's draft, rewritten. Returns only the new text. */
export async function rewriteDraft(db: Db, text: string, mode: RewriteMode) {
  const agent = await helper(
    db,
    `You rewrite a message a shop teammate is about to send to a customer. ${REWRITE_MODES[mode]} ` +
      'Keep prices, numbers, names and links exactly. Reply with the rewritten message only, no quotes or notes.',
  )
  const result = await agent.generate(text)
  return result.text.trim()
}
