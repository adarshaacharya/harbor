import { type TriageInput, triageState } from './questions.ts'

export type LabelDefinition = { name: string; description: string }

/** One yes/no question per label; the description is what Jev goes by. */
export const labelQuestion = (l: LabelDefinition) => ({
  type: 'boolean' as const,
  instructions: `The customer’s newest message fits the shop’s label “${l.name}”: ${l.description}`,
})

/**
 * How likely each of the shop's labels fits the customer's newest message, one yes/no question per label (a chat
 * can get several). Labels are only the shop's own: Jev picks from them and never invents one.
 */
export async function labelWithJev(input: TriageInput, labels: LabelDefinition[], apiKey: string) {
  const { jevClassifier } = await import('./jev.ts')
  const result = await jevClassifier(apiKey).decide({
    state: triageState(input),
    questions: Object.fromEntries(labels.map((l, i) => [`label${i}`, labelQuestion(l)])),
  })
  const answers = result.answers as Record<string, { type: string; probability?: number }>
  return {
    chances: labels.map((l, i) => {
      const a = answers[`label${i}`]
      return { name: l.name, chance: a?.type === 'boolean' ? (a.probability ?? 0) : 0 }
    }),
    inputTokens: result.usage.inputTokens ?? 0,
    model: result.response?.modelId ?? 'jev-latest',
  }
}
