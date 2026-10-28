import { type AiSettingsRow, decryptSecret } from '@omni/db'
import { TypeSafeClient } from '@typesafe-ai/sdk'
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
 * The decisions the app acts on (needs a reply, needs a person, worth remembering), without the topic question
 * nothing uses yet. The signal bounds the whole call, retries included.
 */
export async function decideWithJev(input: TriageInput, apiKey: string, signal: AbortSignal) {
  const { answers, usage, model } = await clientFor(apiKey).systemOne(
    {
      state: triageState(input),
      questions: {
        needsReply: { type: 'noul', ...TRIAGE_QUESTIONS.needsReply },
        handover: { type: 'noul', ...TRIAGE_QUESTIONS.handover },
        memorable: { type: 'noul', ...TRIAGE_QUESTIONS.memorable },
      },
    },
    { signal },
  )
  return {
    needsReply: answers.needsReply.noul,
    handover: answers.handover.noul,
    memorable: answers.memorable.noul,
    model,
    inputTokens: usage.input_tokens ?? 0,
  }
}
