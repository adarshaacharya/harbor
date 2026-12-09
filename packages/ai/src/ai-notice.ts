import { getAiSettingsCached, getDb } from '@harbor/db'
import { jevAccessOf, jevClassifier } from './triage/jev.ts'
import { recordDirectCall } from './usage.ts'

/**
 * Telling customers they talk to an AI (EU AI Act, Article 50). The agent says it itself on its first message of a
 * chat, in the customer's language; code then checks the reply did, and adds a fixed line when it didn't (or when
 * the check can't run), so a prompt the customer talks around can't drop it.
 */

/** Joins the run's note on the AI's first message in a chat. */
export const AI_NOTICE_NOTE =
  '[This is your first message in this chat. Start with one short line, in the customer’s language, saying you are the shop’s AI assistant and they can ask for a person any time. Then answer.]'

/** The line added when the reply didn't say it. */
export const aiNoticeLine = (shop: string, name?: string) =>
  `${name ? `${name}, ` : ''}${shop}’s AI assistant here. Ask for a person any time.`

export type SaysItsAiJudge = (reply: string) => Promise<boolean>

/** Whether a reply tells the customer they're talking to an AI, in any language. No Decisions model: no. */
export const judgeSaysItsAi: SaysItsAiJudge = async (reply) => {
  const jev = jevAccessOf(await getAiSettingsCached(getDb()))
  if (!jev || !reply.trim()) return false
  const result = await jevClassifier(jev.key, jev.route).decide({
    state: { reply: reply.slice(0, 1500) },
    questions: {
      says: {
        type: 'boolean' as const,
        instructions:
          'A shop sent `reply` to a customer in a chat. It may be in any language or script. Does it plainly tell the ' +
          'customer that they are talking to an AI, a bot or a virtual or automated assistant?',
        criteria: {
          true: 'A reader would learn from it that an AI or bot is answering.',
          false: 'It doesn’t say so, or only hints at it.',
        },
      },
    },
    abortSignal: AbortSignal.timeout(10_000),
    maxRetries: 1,
  })
  await recordDirectCall({
    source: 'helpers',
    agent: 'ai-notice.jev',
    provider: jev.route.via,
    model: jev.route.via === 'typesafe' ? (result.response?.modelId ?? 'jev-latest') : jev.route.model,
    inputTokens: result.usage.inputTokens ?? 0,
  })
  const a = result.answers.says as { type: string; probability?: number } | undefined
  return a?.type === 'boolean' && (a.probability ?? 0) >= 0.5
}

/** The reply as sent: unchanged when it already says it's an AI, else with the line on top. */
export async function withAiNotice(reply: string, line: string, judge: SaysItsAiJudge = judgeSaysItsAi) {
  let says = false
  try {
    says = await judge(reply)
  } catch {
    // The check failed: add the line rather than risk not saying it.
  }
  return says ? reply : `${line}\n\n${reply}`
}
