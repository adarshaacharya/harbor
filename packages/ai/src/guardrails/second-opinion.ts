import { RequestContext } from '@mastra/core/request-context'
import { z } from 'zod'
import { getMastra } from '../index.ts'

/** Jev scores between these are unsure; the writing model answers instead. In the eval this made both checks 100%. */
export const UNSURE = [0.15, 0.85] as const
export const isUnsure = (p: number) => p >= UNSURE[0] && p < UNSURE[1]

/** The same yes/no question, asked of the shop's writing model; its cost shows as "Guardrail checks". */
export async function secondOpinion(
  question: { instructions: string; criteria: { true: string; false: string } },
  state: unknown,
) {
  const requestContext = new RequestContext<{ task: string; instructions: string }>()
  requestContext.set('task', 'guardrail')
  requestContext.set(
    'instructions',
    `You check a shop's chat. Answer yes or no: ${question.instructions} Yes means: ${question.criteria.true} No means: ${question.criteria.false}`,
  )
  const result = await getMastra()
    .getAgentById('copilot')
    .generate(JSON.stringify(state), {
      requestContext,
      structuredOutput: { schema: z.object({ yes: z.boolean() }), jsonPromptInjection: 'auto' },
    })
  return (result.object as { yes: boolean }).yes
}
