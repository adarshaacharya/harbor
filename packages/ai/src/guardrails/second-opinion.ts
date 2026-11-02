import { RequestContext } from '@mastra/core/request-context'
import { getAiSettingsCached, getDb } from '@omni/db'
import { z } from 'zod'
import { getMastra } from '../index.ts'
import { jevAccessOf, jevClassifier } from '../triage/jev.ts'
import { recordDirectCall } from '../usage.ts'

type Question = { instructions: string; criteria: { true: string; false: string } }

/** Jev scores between these are unsure; the writing model answers instead. */
export const UNSURE = [0.15, 0.85] as const
/**
 * Per check, where Jev can be trusted. `kind` lets a check that Jev finds hard (like promises about delivery) widen
 * the range, so more of its cases go to the writing model.
 */
const UNSURE_BY_KIND: Partial<Record<string, readonly [number, number]>> = {}
export const isUnsure = (p: number, kind?: string) => {
  const [low, high] = (kind && UNSURE_BY_KIND[kind]) || UNSURE
  return p >= low && p < high
}

/**
 * A short reason first, then the answer: asked for a bare true/false (a field named "yes"), models leaned to yes and
 * flagged correct replies; reasoning one line before answering fixed it.
 */
const verdict = z.object({
  reason: z.string().describe('One line: what in the facts settles it'),
  answer: z.enum(['yes', 'no']),
})

async function ask(agentId: 'copilot' | 'decisions', question: Question, state: unknown) {
  const requestContext = new RequestContext<{ task: string; instructions: string }>()
  requestContext.set('task', 'guardrail')
  requestContext.set(
    'instructions',
    `You check a shop's chat against its facts. Question: ${question.instructions}\nAnswer "yes" when: ${question.criteria.true}\nAnswer "no" when: ${question.criteria.false}\nGive a one-line reason from the facts first, then the answer.`,
  )
  const result = await getMastra()
    .getAgentById(agentId)
    .generate(JSON.stringify(state), {
      requestContext,
      structuredOutput: { schema: verdict, jsonPromptInjection: 'auto' },
    })
  return (result.object as z.infer<typeof verdict>).answer === 'yes'
}

/** The same yes/no question, asked of the shop's writing model; its cost shows as "Guardrail checks". */
export const secondOpinion = (question: Question, state: unknown) => ask('copilot', question, state)

/** The same yes/no question on the shop's Decisions model (the cheap one picked for decisions, else the writing model). */
export const decisionsOpinion = (question: Question, state: unknown) => ask('decisions', question, state)

/**
 * A yes/no check on the model whose job it is: Jev when the shop has it, with the writing model only for the few it's
 * unsure about; otherwise the shop's Decisions model. `use` names the check in AI usage.
 */
export async function judge(question: Question, state: unknown, use: string) {
  const jev = jevAccessOf(await getAiSettingsCached(getDb()))
  if (!jev) return decisionsOpinion(question, state)
  try {
    const result = await jevClassifier(jev.key, jev.route).decide({
      // Plain JSON, the shape a classifier takes.
      state: JSON.parse(JSON.stringify(state)),
      questions: { check: { type: 'boolean', ...question } },
      abortSignal: AbortSignal.timeout(5000),
      maxRetries: 0,
    })
    await recordDirectCall({
      source: 'helpers',
      agent: `${use}.jev`,
      provider: jev.route.via,
      model: jev.route.via === 'typesafe' ? (result.response?.modelId ?? 'jev-latest') : jev.route.model,
      inputTokens: result.usage.inputTokens ?? 0,
    })
    const answer = result.answers.check as { type: string; probability?: number }
    const p = answer.type === 'boolean' ? (answer.probability ?? 0) : 0.5
    if (!isUnsure(p)) return p >= 0.5
  } catch {
    // Jev slow or down: the writing model answers this one.
  }
  return secondOpinion(question, state)
}
