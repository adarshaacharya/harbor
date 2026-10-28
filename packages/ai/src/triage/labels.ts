import { TypeSafeClient } from '@typesafe-ai/sdk'
import { type TriageInput, triageState } from './questions.ts'

export type LabelDefinition = { name: string; description: string }

const clients = new Map<string, TypeSafeClient>()

/** One yes/no question per label; the description is what Jev goes by. */
export const labelQuestion = (l: LabelDefinition) => ({
  type: 'noul' as const,
  instructions: `The customer’s newest message fits the shop’s label “${l.name}”: ${l.description}`,
})

/**
 * How likely each of the shop's labels fits the customer's newest message, one yes/no question per label (a chat
 * can get several). Labels are only the shop's own: Jev picks from them and never invents one.
 */
export async function labelWithJev(
  input: TriageInput,
  labels: LabelDefinition[],
  apiKey: string,
  signal?: AbortSignal,
) {
  const client = clients.get(apiKey) ?? new TypeSafeClient({ apiKey })
  clients.set(apiKey, client)
  const questions = Object.fromEntries(labels.map((l, i) => [`label${i}`, labelQuestion(l)]))
  const { answers, usage, model } = await client.systemOne({ state: triageState(input), questions }, { signal })
  return {
    chances: labels.map((l, i) => ({ name: l.name, chance: (answers[`label${i}`] as { noul: number }).noul })),
    inputTokens: usage.input_tokens ?? 0,
    model,
  }
}
