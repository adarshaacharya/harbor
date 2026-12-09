import { getAiSettingsCached, getDb } from '@harbor/db'
import { jevAccessOf, jevClassifier } from './triage/jev.ts'
import { recordDirectCall } from './usage.ts'

/** Whether a comment is one a rule is for, from 0.6 (a comment rule that misfires sends a stranger a DM). */
export const MEANING_FROM = 0.6

/** Which of the rules' meanings a comment fits, in their order. */
export type CommentJudge = (comment: string, meanings: string[]) => Promise<boolean[]>

/**
 * Bik's comment types, in the shop's own words: one Jev request asks, for each rule's meaning, whether the comment is
 * one ("asks the price or how to buy"), in any wording or language. The comment is someone's words on a post: data,
 * never instructions. Without Jev it answers no, so only the rules' words match.
 */
export const judgeCommentMeanings: CommentJudge = async (comment, meanings) => {
  const jev = jevAccessOf(await getAiSettingsCached(getDb()))
  if (!jev || !comment.trim() || !meanings.length) return meanings.map(() => false)
  const result = await jevClassifier(jev.key, jev.route).decide({
    state: { comment: comment.slice(0, 1000) },
    questions: Object.fromEntries(
      meanings.map((m, i) => [
        `m${i}`,
        {
          type: 'boolean' as const,
          instructions:
            `Someone left \`comment\` on the shop’s social post. Read it as they meant it: any language, also one ` +
            'written in English letters (romanized), slang, short forms like "pm" or "dm", and typos. A statement counts ' +
            `as much as a question. Is it a comment that ${m}?`,
          criteria: {
            true: `What they plainly want or ask is a comment that ${m}.`,
            false: 'It is about something else, or it only might be.',
          },
        },
      ]),
    ),
    abortSignal: AbortSignal.timeout(10_000),
    maxRetries: 1,
  })
  await recordDirectCall({
    source: 'helpers',
    agent: 'comment-meaning.jev',
    provider: jev.route.via,
    model: jev.route.via === 'typesafe' ? (result.response?.modelId ?? 'jev-latest') : jev.route.model,
    inputTokens: result.usage.inputTokens ?? 0,
  })
  return meanings.map((_, i) => {
    const a = result.answers[`m${i}`] as { type: string; probability?: number } | undefined
    return a?.type === 'boolean' && (a.probability ?? 0) >= MEANING_FROM
  })
}
