import { BUYING_INTENTS } from '@harbor/shared'
import { RequestContext } from '@mastra/core/request-context'
import { z } from 'zod'
import { GUARD_QUESTIONS } from '../guardrails/questions.ts'
import { getMastra } from '../index.ts'
import type { LabelDefinition } from './labels.ts'
import {
  ASKS_FOR_PERSON_QUESTION,
  BUYING_QUESTION,
  TRIAGE_INTENTS,
  TRIAGE_QUESTIONS,
  type TriageInput,
  type TriageIntent,
  type TriageResult,
  triageState,
} from './questions.ts'
import { type RouteOption, routeQuestion, toRoute } from './routing.ts'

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

/**
 * The live decisions with the shop's own chat model, for shops without a TypeSafe key: the same questions and
 * wording as Jev, answered yes or no. Its cost is recorded like any agent call.
 */
export async function decideWithChatModel(
  input: TriageInput,
  signal: AbortSignal,
  labels: LabelDefinition[] = [],
  withTrick = false,
  routes: RouteOption[] = [],
) {
  const routing = routes.length ? routeQuestion(routes) : undefined
  const questions = [
    ...Object.entries(TRIAGE_QUESTIONS)
      .filter(([key]) => key !== 'intent')
      .map(([key, q]) => `- ${key}: ${q.instructions} ${JSON.stringify(q.criteria)}`),
    ...(withTrick
      ? [`- trick: ${GUARD_QUESTIONS.trick.instructions} ${JSON.stringify(GUARD_QUESTIONS.trick.criteria)}`]
      : []),
    `- asksForPerson: ${ASKS_FOR_PERSON_QUESTION.instructions} ${JSON.stringify(ASKS_FOR_PERSON_QUESTION.criteria)}`,
    `- buying (pick one): ${BUYING_QUESTION.instructions} ${JSON.stringify(BUYING_QUESTION.criteria)}`,
    ...(routing ? [`- agent (pick one key): ${routing.instructions} ${JSON.stringify(routing.criteria)}`] : []),
  ]
  const schema = z.object({
    needsReply: z.boolean(),
    handover: z.boolean(),
    asksForPerson: z.boolean(),
    memorable: z.boolean(),
    trick: z.boolean().optional(),
    buying: z.enum(BUYING_INTENTS).optional(),
    labels: z.array(z.string()).optional(),
    agent: z.string().optional(),
  })
  const labelText = labels.length
    ? `\nThe shop's labels (list in "labels" only those that clearly fit the newest message, by exact name):\n${labels.map((l) => `- ${l.name}: ${l.description}`).join('\n')}`
    : ''
  const requestContext = new RequestContext<{ task: string; instructions: string; eval: boolean }>()
  requestContext.set('task', 'decisions')
  requestContext.set(
    'instructions',
    `You check a shop's chat. Answer yes (true) or no (false) about the customer's newest message (and pick one for buying):\n${questions.join('\n')}${labelText}`,
  )
  requestContext.set('eval', false)
  const result = await getMastra()
    .getAgentById('decisions')
    .generate(JSON.stringify(triageState(input)), {
      requestContext,
      abortSignal: signal,
      structuredOutput: { schema, jsonPromptInjection: 'auto' },
    })
  const a = schema.parse(result.object)
  const fits = new Set(a.labels ?? [])
  return {
    needsReply: a.needsReply ? 1 : 0,
    handover: a.handover ? 1 : 0,
    memorable: a.memorable ? 1 : 0,
    asksForPerson: a.asksForPerson ? 1 : 0,
    trick: withTrick ? (a.trick ? 1 : 0) : undefined,
    buying: a.buying,
    buyingConfidence: null,
    labels: Object.fromEntries(labels.map((l) => [l.name, fits.has(l.name) ? 1 : 0])),
    // A chat model's pick comes without a probability: it counts as sure.
    route: toRoute(routes, a.agent, null),
    model: 'chat-model',
  }
}
