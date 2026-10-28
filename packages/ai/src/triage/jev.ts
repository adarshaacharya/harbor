import { type AiSettingsRow, decryptSecret } from '@omni/db'
import { TypeSafeClient } from '@typesafe-ai/sdk'
import { type LabelDefinition, labelQuestion } from './labels.ts'
import { TRIAGE_QUESTIONS, type TriageInput, type TriageResult, triageState } from './questions.ts'

const clients = new Map<string, TypeSafeClient>()
const clientFor = (apiKey: string) => {
  const client = clients.get(apiKey) ?? new TypeSafeClient({ apiKey })
  clients.set(apiKey, client)
  return client
}

/** The shop's TypeSafe key from Settings → AI model (never env), or undefined when quick checks are off. */
export const checksKeyOf = (settings: AiSettingsRow) =>
  settings.checksKeyEncrypted ? decryptSecret(settings.checksKeyEncrypted) : undefined

/** The quick checks with TypeSafe's Jev: one request, the four questions answered in parallel. */
export async function triageWithJev(input: TriageInput, apiKey: string): Promise<TriageResult> {
  const started = Date.now()
  const { answers, usage } = await clientFor(apiKey).systemOne({
    state: triageState(input),
    questions: {
      needsReply: { type: 'noul', ...TRIAGE_QUESTIONS.needsReply },
      handover: { type: 'noul', ...TRIAGE_QUESTIONS.handover },
      memorable: { type: 'noul', ...TRIAGE_QUESTIONS.memorable },
      intent: { type: 'choice', ...TRIAGE_QUESTIONS.intent },
    },
  })
  return {
    needsReply: answers.needsReply.noul,
    handover: answers.handover.noul,
    memorable: answers.memorable.noul,
    intent: answers.intent.choice,
    intentConfidence: answers.intent.confidence,
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    ms: Date.now() - started,
  }
}

/**
 * The decisions the app acts on (needs a reply, needs a person, worth remembering) and the shop's auto-applied
 * labels, in one request; not the topic question nothing uses yet. The signal bounds the whole call, retries
 * included.
 */
export async function decideWithJev(
  input: TriageInput,
  apiKey: string,
  signal: AbortSignal,
  labels: LabelDefinition[] = [],
) {
  const { answers, usage, model } = await clientFor(apiKey).systemOne(
    {
      state: triageState(input),
      questions: {
        needsReply: { type: 'noul', ...TRIAGE_QUESTIONS.needsReply },
        handover: { type: 'noul', ...TRIAGE_QUESTIONS.handover },
        memorable: { type: 'noul', ...TRIAGE_QUESTIONS.memorable },
        ...Object.fromEntries(labels.map((l, i) => [`label${i}`, labelQuestion(l)])),
      },
    },
    { signal },
  )
  const chance = (key: string) => (answers as Record<string, { noul: number }>)[key]?.noul ?? 0
  return {
    needsReply: chance('needsReply'),
    handover: chance('handover'),
    memorable: chance('memorable'),
    labels: Object.fromEntries(labels.map((l, i) => [l.name, chance(`label${i}`)])),
    model,
    inputTokens: usage.input_tokens ?? 0,
  }
}
