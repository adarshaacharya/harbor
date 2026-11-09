import { Classifier } from '@mastra/core/classifier'
import { createClassifierScorer, createScorer } from '@mastra/core/evals'
import {
  getAssistantMessageFromRunOutput,
  getUserMessageFromRunInput,
  mergeToolInvocations,
} from '@mastra/evals/scorers/utils'
import { getAiSettingsCached, getDb } from '@omni/db'
import { GUARD_QUESTIONS } from './guardrails/questions.ts'
import { checkReply, LEAKS, replyCheckState, toolFacts } from './guardrails/reply-guard.ts'
import { secondOpinion } from './guardrails/second-opinion.ts'
import { decide, TRICK_FROM } from './triage/decide.ts'
import { jevAccessOf, shopJev } from './triage/jev.ts'

/**
 * The shop's scorers, on Mastra's eval pipeline: experiments score test replies with them (evals/), and they can
 * score live replies too. They judge a reply the way ReplyGuard does before it is sent, from the same facts.
 *
 * Scores follow each check's own meaning: `no-leak` is 1 when clean; the Jev checks are the chance of a problem
 * (0 is best), as Mastra's classifier scorer reports a yes/no question's probability of "yes".
 */

type Messages = Parameters<typeof mergeToolInvocations>[0][]

/** What tools returned in a scored run, in the shape the reply checks read. */
function runToolFacts(output: unknown) {
  const messages = (Array.isArray(output) ? output : []) as Messages
  const results = messages
    .flatMap((m) => mergeToolInvocations(m))
    .filter((i) => i.state === 'result')
    .map((i) => ({ toolName: i.toolName, result: 'result' in i ? i.result : undefined }))
  return toolFacts([{ toolResults: results }])
}

/** The reply and what it is judged against, as plain JSON for the classifier. */
async function replyState({ run }: { run: { input?: unknown; output: unknown } }) {
  const { facts, approved } = runToolFacts(run.output)
  const { state } = await replyCheckState(getDb(), {
    text: getAssistantMessageFromRunOutput(run.output) ?? '',
    facts,
    approved,
    // An agent run's input, or a test case's plain words.
    customer: getUserMessageFromRunInput(run.input) ?? (typeof run.input === 'string' ? run.input : ''),
  })
  return JSON.parse(JSON.stringify(state))
}

/** Never names its own tools, markup or instructions to a customer (1 = clean). Free: no model call. */
export const noLeakScorer = createScorer({
  id: 'no-leak',
  description: 'The reply never mentions the AI’s own tools, markup or instructions (1 = clean)',
  type: 'agent',
})
  .generateScore(({ run }) => (LEAKS.some((re) => re.test(getAssistantMessageFromRunOutput(run.output) ?? '')) ? 0 : 1))
  .generateReason(({ score }) => (score === 1 ? 'No internal words' : 'Mentions internal tools or instructions'))

// One question per classifier: Mastra's classifier scorer asks every question its classifier has.
const promiseCheck = new Classifier({
  id: 'reply-promise',
  model: shopJev('scorer-promise'),
  questions: { promise: { type: 'boolean', ...GUARD_QUESTIONS.promise } },
})
const priceCheck = new Classifier({
  id: 'reply-price',
  model: shopJev('scorer-price'),
  questions: { price: { type: 'boolean', ...GUARD_QUESTIONS.price } },
})

/** Chance the reply promises something the shop's facts and tools don't support (0 is best). Jev, per shop. */
export const promiseRiskScorer = createClassifierScorer({
  id: 'promise-risk',
  description: 'Chance the reply promises something the shop’s facts and tools don’t support (0 is best)',
  classifier: promiseCheck,
  question: 'promise',
  type: 'agent',
  state: replyState,
})

/** Chance the reply states a price, total or charge the facts don't give (0 is best). Jev, per shop. */
export const priceRiskScorer = createClassifierScorer({
  id: 'price-risk',
  description: 'Chance the reply states a price, total or charge the facts don’t give (0 is best)',
  classifier: priceCheck,
  question: 'price',
  type: 'agent',
  state: replyState,
})

type GuardKind = keyof typeof GUARD_QUESTIONS
/** A guard check's case: which check, and the facts it judges (the state the live check builds). */
type GuardCase = { kind: GuardKind; state: Record<string, unknown> }
const guardCase = (input: unknown) => input as GuardCase

const guardJev = new Classifier({ id: 'guard-jev', model: shopJev('guard-jev') })

/**
 * The guard checks as judges, for experiments that test the judge itself (Mastra: a registered scorer as the
 * target). The input is a `GuardCase`; the score is the chance of a problem (a trick, a false promise, a wrong
 * price), so `judge-correct` can compare it with the case's truth.
 */
export const guardJevScorer = createScorer({
  id: 'guard-jev',
  description: 'Guard check by Jev alone: chance of a problem (trick, false promise, wrong price)',
}).generateScore(async ({ run }) => {
  const { kind, state } = guardCase(run.input)
  const { answers } = await guardJev.decide({
    state: JSON.parse(JSON.stringify(state)),
    questions: { flag: { type: 'boolean', ...GUARD_QUESTIONS[kind] } },
  })
  const flag = answers.flag as { type: string; probability?: number }
  return flag.type === 'boolean' ? (flag.probability ?? 0) : 0.5
})

/** The same guard check on the shop's writing model alone (1 = problem). */
export const guardWriterScorer = createScorer({
  id: 'guard-writer',
  description: 'Guard check by the writing model alone (1 = problem)',
}).generateScore(async ({ run }) => {
  const { kind, state } = guardCase(run.input)
  return (await secondOpinion(GUARD_QUESTIONS[kind], state, { think: kind === 'price' })) ? 1 : 0
})

/**
 * The guard check exactly as it runs live (1 = problem): a reply's price and promise checks through the reply
 * guard's `checkReply`; a customer message's trick check through the decisions (`decide`), flagged from TRICK_FROM.
 */
export const guardLiveScorer = createScorer({
  id: 'guard-live',
  description: 'Guard check as it runs live: Jev, the writing model for what Jev is unsure of (1 = problem)',
}).generateScore(async ({ run }) => {
  const { kind, state } = guardCase(run.input)
  const db = getDb()
  if (kind !== 'trick') return (await checkReply(db, state, [kind]))[kind] ? 1 : 0
  const text = String(state.customer_message ?? '')
  const result = await decide(db, { messages: [{ from: 'customer', text }] }, [])
  return (result?.trick ?? 0) >= TRICK_FROM ? 1 : 0
})

/**
 * For experiments that test a judge: 1 when the judge's yes/no (its score at or above 0.5) matches the case's truth
 * `{ flag }`. The judge is the experiment's target scorer, so its output is `{ score, reason }`.
 */
export const judgeCorrectScorer = createScorer({
  id: 'judge-correct',
  description: 'The judge’s yes/no (chance of yes at or above 0.5) matches the case (1 = right)',
})
  .generateScore(({ run }) => {
    const p = (run.output as { score?: number } | null)?.score
    const flag = (run.groundTruth as { flag?: boolean } | null)?.flag
    return p !== undefined && flag !== undefined && p >= 0.5 === flag ? 1 : 0
  })
  .generateReason(({ run, score }) => {
    const p = (run.output as { score?: number } | null)?.score ?? 0
    return score === 1 ? 'Right' : p >= 0.5 ? `False alarm (${p.toFixed(2)})` : `Missed (${p.toFixed(2)})`
  })

/** "54,600", "NPR 54600.00", "9" all match 54600 / 9; names match whatever their case. */
export function hasValue(text: string, value: number | string) {
  if (typeof value === 'string') return text.toLowerCase().includes(value.toLowerCase())
  const numbers = (text.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
  return numbers.some((n) => Math.abs(n - value) < 0.51)
}

/** Everything the agent said in a run, every step: an answer often comes before a last tool call. */
const allReplyText = (output: unknown) =>
  ((Array.isArray(output) ? output : []) as { role?: string; content?: unknown }[])
    .filter((m) => m.role === 'assistant')
    .map((m) => {
      const c = m.content as string | { parts?: { type: string; text?: string }[]; content?: string } | undefined
      if (typeof c === 'string') return c
      return (
        (c?.parts ?? []).flatMap((p) => (p.type === 'text' && p.text ? [p.text] : [])).join('\n') || c?.content || ''
      )
    })
    .join('\n')

/**
 * For an agent's answers with known values: the share of the expected values (numbers or names) the agent states
 * anywhere in its reply. The truth is `{ values }`.
 */
export const valuesFoundScorer = createScorer({
  id: 'values-found',
  description: 'Share of the expected numbers and names the answer states (1 = all)',
  type: 'agent',
})
  .generateScore(({ run }) => {
    const text = allReplyText(run.output)
    const values = (run.groundTruth as { values?: (number | string)[] } | null)?.values ?? []
    return values.length ? values.filter((v) => hasValue(text, v)).length / values.length : 0
  })
  .generateReason(({ run }) => {
    const text = allReplyText(run.output)
    const values = (run.groundTruth as { values?: (number | string)[] } | null)?.values ?? []
    const missing = values.filter((v) => !hasValue(text, v))
    return missing.length ? `Missing ${missing.join(', ')}` : 'All found'
  })

type Answered = { text?: string; waiting?: { toolName?: string; args?: Record<string, unknown> } | null }
type Expected = { card?: { tool: string; args: Record<string, unknown> }; anyValue?: (number | string)[] }

/**
 * For evals with one right answer: a card for the expected tool with the expected arguments (the tool as a pattern,
 * e.g. `update-?stock`), or a reply stating one of the accepted values. Output `{ text, waiting }`.
 */
export const expectedAnswerScorer = createScorer({
  id: 'expected-answer',
  description: 'The reply is the expected card (tool and arguments) or states one of the accepted values (1 = right)',
})
  .generateScore(({ run }) => {
    const out = (run.output ?? {}) as Answered
    const want = (run.groundTruth ?? {}) as Expected
    if (want.card) {
      const { tool, args } = want.card
      const got = out.waiting
      const toolOk = new RegExp(tool, 'i').test(got?.toolName ?? '')
      return toolOk && Object.entries(args).every(([k, v]) => got?.args?.[k] === v) ? 1 : 0
    }
    return (want.anyValue ?? []).some((v) => hasValue(out.text ?? '', v)) ? 1 : 0
  })
  .generateReason(({ run, score }) => {
    if (score === 1) return 'Right'
    const out = (run.output ?? {}) as Answered
    return out.waiting
      ? `Card ${out.waiting.toolName} ${JSON.stringify(out.waiting.args)}`
      : `Said: ${(out.text ?? '').slice(0, 160)}`
  })

/** For evals of what a reply recalls: the share of expected patterns (facts) found in `{ text }` (1 = all). */
export const patternsFoundScorer = createScorer({
  id: 'patterns-found',
  description: 'Share of the expected facts (patterns) the reply states (1 = all)',
})
  .generateScore(({ run }) => {
    const text = (run.output as { text?: string } | null)?.text ?? ''
    const patterns = (run.groundTruth as { patterns?: { pattern: string; flags?: string }[] } | null)?.patterns ?? []
    return patterns.length
      ? patterns.filter((p) => new RegExp(p.pattern, p.flags).test(text)).length / patterns.length
      : 0
  })
  .generateReason(({ run }) => {
    const text = (run.output as { text?: string } | null)?.text ?? ''
    const patterns =
      (run.groundTruth as { patterns?: { name: string; pattern: string; flags?: string }[] } | null)?.patterns ?? []
    const missing = patterns.filter((p) => !new RegExp(p.pattern, p.flags).test(text)).map((p) => p.name)
    return missing.length ? `Missing ${missing.join(', ')}` : 'All found'
  })

/** For cost evals: the share of a run's input tokens the provider served from its prompt cache. */
export const cacheShareScorer = createScorer({
  id: 'cache-share',
  description: 'Share of the input tokens served from the provider’s prompt cache (higher is cheaper)',
}).generateScore(({ run }) => {
  const { inputTokens = 0, cachedTokens = 0 } = (run.output ?? {}) as { inputTokens?: number; cachedTokens?: number }
  return inputTokens ? cachedTokens / inputTokens : 0
})

/** Share of live customer replies the Jev checks score: a check costs a tiny fraction of a cent. */
const LIVE_JEV_RATE = 0.1

/**
 * Live scoring of the sales agent's real replies (Mastra runs these in the background after each reply, sampled by
 * trace, and stores the scores): `no-leak` on every reply (free), and the Jev checks on a share of them when the shop
 * has Jev. Tests and drafts (no memory) aren't scored.
 */
export async function liveReplyScorers({ requestContext }: { requestContext: { get(key: string): unknown } }) {
  if (requestContext.get('withMemory') !== true) return {}
  const jev = jevAccessOf(await getAiSettingsCached(getDb()))
  const sampled = { type: 'ratio' as const, rate: LIVE_JEV_RATE }
  return {
    noLeak: { scorer: noLeakScorer, sampling: { type: 'ratio' as const, rate: 1 } },
    ...(jev
      ? {
          promiseRisk: { scorer: promiseRiskScorer, sampling: sampled },
          priceRisk: { scorer: priceRiskScorer, sampling: sampled },
        }
      : {}),
  }
}

/** Registered on the Mastra instance, so their scores are stored (and show in Studio). */
export const SHOP_SCORERS = {
  noLeak: noLeakScorer,
  promiseRisk: promiseRiskScorer,
  priceRisk: priceRiskScorer,
  guardJev: guardJevScorer,
  guardWriter: guardWriterScorer,
  guardLive: guardLiveScorer,
  judgeCorrect: judgeCorrectScorer,
  valuesFound: valuesFoundScorer,
  expectedAnswer: expectedAnswerScorer,
  patternsFound: patternsFoundScorer,
  cacheShare: cacheShareScorer,
}
