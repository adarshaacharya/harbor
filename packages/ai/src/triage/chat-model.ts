import { RequestContext } from '@mastra/core/request-context'
import { z } from 'zod'
import { getMastra } from '../index.ts'
import {
  TRIAGE_INTENTS,
  TRIAGE_QUESTIONS,
  type TriageInput,
  type TriageIntent,
  type TriageResult,
  triageState,
} from './questions.ts'

const answer = z.object({
  needsReply: z.boolean(),
  handover: z.boolean(),
  memorable: z.boolean(),
  intent: z.enum(Object.keys(TRIAGE_INTENTS) as [TriageIntent, ...TriageIntent[]]),
})

const INSTRUCTIONS = `You check a shop's chat. Answer four questions about the customer's newest message, using these definitions:
${Object.entries(TRIAGE_QUESTIONS)
  .map(([key, q]) => `- ${key}: ${q.instructions} ${JSON.stringify(q.criteria)}`)
  .join('\n')}`

/** The same quick checks with the shop's chat model, for comparison. */
export async function triageWithChatModel(input: TriageInput, opts: { eval?: boolean } = {}): Promise<TriageResult> {
  const requestContext = new RequestContext<{ task: string; instructions: string; eval: boolean }>()
  requestContext.set('task', 'triage')
  requestContext.set('instructions', INSTRUCTIONS)
  requestContext.set('eval', Boolean(opts.eval))
  const started = Date.now()
  const result = await getMastra()
    .getAgentById('copilot')
    .generate(JSON.stringify(triageState(input)), {
      requestContext,
      structuredOutput: { schema: answer, jsonPromptInjection: 'auto' },
    })
  const a = answer.parse(result.object)
  return {
    needsReply: a.needsReply ? 1 : 0,
    handover: a.handover ? 1 : 0,
    memorable: a.memorable ? 1 : 0,
    intent: a.intent,
    intentConfidence: null,
    inputTokens: result.usage?.inputTokens ?? 0,
    outputTokens: result.usage?.outputTokens ?? 0,
    ms: Date.now() - started,
  }
}
