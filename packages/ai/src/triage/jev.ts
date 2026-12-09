import { createTypeSafeAi } from '@ai-sdk/typesafe-ai'
import { type AiSettingsRow, decryptSecret, getAiSettingsCached, getDb } from '@harbor/db'
import type { BuyingIntent } from '@harbor/shared'
import { isGatewayJev } from '@harbor/shared'
import { Classifier } from '@mastra/core/classifier'
import { GUARD_QUESTIONS } from '../guardrails/questions.ts'
import { recordDirectCall } from '../usage.ts'
import { type LabelDefinition, labelQuestion } from './labels.ts'
import {
  ASKS_FOR_PERSON_QUESTION,
  BUYING_QUESTION,
  TRIAGE_QUESTIONS,
  type TriageInput,
  type TriageResult,
  triageState,
} from './questions.ts'
import { type RouteOption, routeQuestion, toRoute } from './routing.ts'

const MODEL = 'jev-latest'
const classifiers = new Map<string, Classifier>()

/** Where Jev is reached: TypeSafe itself with its key, or a gateway (same SDK, its System One API) with that key. */
export type JevRoute = { via: 'typesafe' } | { via: 'openrouter' | 'vercel'; model: string }

/** Each gateway's TypeSafe-compatible address; the SDK adds /systemone. */
const GATEWAY_BASE = {
  openrouter: 'https://openrouter.ai/api/v1',
  vercel: 'https://ai-gateway.vercel.sh/typesafe/v1',
} as const

/**
 * A Mastra classifier on TypeSafe's Jev with the shop's key, questions given per call. Mastra traces each call as
 * a classifier span, so it shows in the Why? inspector.
 */
export function jevClassifier(apiKey: string, route: JevRoute = { via: 'typesafe' }) {
  const id = `${route.via}:${apiKey}`
  let classifier = classifiers.get(id)
  if (!classifier) {
    const model =
      route.via === 'typesafe'
        ? createTypeSafeAi({ apiKey }).decisionModel(MODEL)
        : createTypeSafeAi({ apiKey, baseURL: GATEWAY_BASE[route.via] }).decisionModel(route.model)
    classifier = new Classifier({ id: 'jev', model })
    classifiers.set(id, classifier)
  }
  return classifier
}

/** The shop's TypeSafe key from Settings → Models, keys & usage (never env), or undefined when Decisions are off. */
export const checksKeyOf = (settings: AiSettingsRow) =>
  settings.checksKeyEncrypted ? decryptSecret(settings.checksKeyEncrypted) : undefined

/**
 * How this shop reaches Jev, if it does: a gateway's key with Jev picked for Decisions, else a TypeSafe key
 * (unless another model was picked for Decisions). Undefined when the shop has no Jev.
 */
export function jevAccessOf(settings: AiSettingsRow): { key: string; route: JevRoute } | undefined {
  if (isGatewayJev(settings.provider, settings.decisionsModel) && settings.apiKeyEncrypted) {
    return {
      key: decryptSecret(settings.apiKeyEncrypted),
      route: { via: settings.provider as 'openrouter' | 'vercel', model: settings.decisionsModel as string },
    }
  }
  const key = settings.decisionsModel ? undefined : checksKeyOf(settings)
  return key ? { key, route: { via: 'typesafe' } } : undefined
}

type DecisionModel = ConstructorParameters<typeof Classifier>[0]['model']
type DecideOptions = Parameters<Extract<DecisionModel, { doDecide: unknown }>['doDecide']>[0]

/**
 * Jev as a decision model for whichever shop is running: each call reads that shop's key (Settings → Models, keys &
 * usage) and records the call's cost under `use`. So one Classifier built at startup, such as a scorer's, works for
 * every shop. It fails when the shop has no Jev.
 */
export function shopJev(use: string): DecisionModel {
  const shape = createTypeSafeAi({ apiKey: 'none' }).decisionModel(MODEL)
  return {
    specificationVersion: 'v4',
    provider: 'typesafe',
    modelId: MODEL,
    supportedQuestionTypes: shape.supportedQuestionTypes,
    async doDecide(options: DecideOptions) {
      const jev = jevAccessOf(await getAiSettingsCached(getDb()))
      if (!jev) throw new Error('This shop has no Decisions model (Jev)')
      const model =
        jev.route.via === 'typesafe'
          ? createTypeSafeAi({ apiKey: jev.key }).decisionModel(MODEL)
          : createTypeSafeAi({ apiKey: jev.key, baseURL: GATEWAY_BASE[jev.route.via] }).decisionModel(jev.route.model)
      // The same call shape; Mastra and the TypeSafe SDK each bundle their own copy of its types.
      const result = await model.doDecide(options as Parameters<typeof model.doDecide>[0])
      await recordDirectCall({
        source: 'helpers',
        agent: `${use}.jev`,
        provider: jev.route.via,
        model: jev.route.via === 'typesafe' ? (result.response?.modelId ?? MODEL) : jev.route.model,
        inputTokens: result.usage?.inputTokens ?? 0,
      })
      return result
    },
  }
}

type Answer = { type: string; probability?: number; choice?: string; probabilities?: Record<string, number> }
/** A refused question counts as "no": the app then behaves as if the check hadn't run. */
export const chance = (a: Answer | undefined) => (a?.type === 'boolean' ? (a.probability ?? 0) : 0)
export const yesNo = (q: { instructions: string; criteria: { true: string; false: string } }) => ({
  type: 'boolean' as const,
  ...q,
})

/** The quick checks with Jev: one request, the four questions answered in parallel (the eval runs these). */
export async function triageWithJev(input: TriageInput, apiKey: string): Promise<TriageResult> {
  const started = Date.now()
  const { answers, usage } = await jevClassifier(apiKey).decide({
    state: triageState(input),
    questions: {
      needsReply: yesNo(TRIAGE_QUESTIONS.needsReply),
      handover: yesNo(TRIAGE_QUESTIONS.handover),
      memorable: yesNo(TRIAGE_QUESTIONS.memorable),
      intent: { type: 'choice', ...TRIAGE_QUESTIONS.intent },
    },
  })
  const intent = answers.intent as Answer
  const picked = (intent.choice ?? 'other') as TriageResult['intent']
  return {
    needsReply: chance(answers.needsReply as Answer),
    handover: chance(answers.handover as Answer),
    memorable: chance(answers.memorable as Answer),
    intent: picked,
    intentConfidence: intent.probabilities?.[picked] ?? null,
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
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
  withTrick = false,
  route: JevRoute = { via: 'typesafe' },
  routes: RouteOption[] = [],
) {
  const result = await jevClassifier(apiKey, route).decide({
    state: triageState(input),
    abortSignal: signal,
    maxRetries: 1,
    questions: {
      needsReply: yesNo(TRIAGE_QUESTIONS.needsReply),
      handover: yesNo(TRIAGE_QUESTIONS.handover),
      asksForPerson: yesNo(ASKS_FOR_PERSON_QUESTION),
      memorable: yesNo(TRIAGE_QUESTIONS.memorable),
      ...(withTrick ? { trick: yesNo(GUARD_QUESTIONS.trick) } : {}),
      buying: { type: 'choice', ...BUYING_QUESTION },
      ...Object.fromEntries(labels.map((l, i) => [`label${i}`, labelQuestion(l)])),
      ...(routes.length ? { agent: { type: 'choice', ...routeQuestion(routes) } } : {}),
    },
  })
  const answers = result.answers as Record<string, Answer>
  const picked = answers.agent?.choice ?? undefined
  const buying = (answers.buying?.choice ?? undefined) as BuyingIntent | undefined
  return {
    needsReply: chance(answers.needsReply),
    handover: chance(answers.handover),
    asksForPerson: chance(answers.asksForPerson),
    memorable: chance(answers.memorable),
    trick: withTrick ? chance(answers.trick) : undefined,
    buying,
    buyingConfidence: buying ? (answers.buying?.probabilities?.[buying] ?? null) : null,
    labels: Object.fromEntries(labels.map((l, i) => [l.name, chance(answers[`label${i}`])])),
    route: toRoute(routes, picked, picked ? (answers.agent?.probabilities?.[picked] ?? null) : null),
    model: result.response?.modelId ?? MODEL,
    inputTokens: result.usage.inputTokens ?? 0,
  }
}
