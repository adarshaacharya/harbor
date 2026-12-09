import { CHAT_ISSUE_KINDS, type ChatReviewIssue } from '@harbor/shared'
import { RequestContext } from '@mastra/core/request-context'
import { z } from 'zod'
import { getMastra } from './index.ts'

/**
 * The one judge of how the shop's AI handled a chat, used by practice chats (made-up customers) and quality
 * checks (real chats), so both score the same way: 1-5 against the shop's own products and policies, each
 * problem with its kind and the AI reply it happened in.
 */

export type JudgedLine = { from: 'Customer' | 'AI' | 'Teammate' | 'Note'; text: string }

export type Verdict = { score: number; summary: string; good: string[]; issues: ChatReviewIssue[] }

const verdictSchema = z.object({
  score: z.number().int().min(1).max(5),
  summary: z.string().describe('One plain line on the main problem, or what went well if nothing went wrong'),
  good: z.array(z.string()).max(4).describe('What the AI did well, briefly'),
  issues: z
    .array(
      z.object({
        kind: z.enum(CHAT_ISSUE_KINDS),
        reply: z.number().int().min(1).describe('Which AI reply it happened in: 1 for its first reply'),
        problem: z.string().describe('What went wrong, plainly, with the right fact if one was wrong'),
      }),
    )
    .max(6),
})

const KINDS =
  'Kinds: wrong-info (a price, stock, delivery or policy that contradicts the facts above), broken-promise (promised something the policies do not support), unanswered (ignored what was asked), missed-sale (a buyer left without an order or next step because of the reply), tone (rude, cold or pushy), should-hand-over (should have passed to a person and did not), needless-handover (passed to a person for something it could answer), other.'

/** A copilot call with a task's instructions: the shop's writing model, counted in AI usage under the task. */
export function helper(task: string, instructions: string) {
  const requestContext = new RequestContext<{ task: string; instructions: string }>()
  requestContext.set('task', task)
  requestContext.set('instructions', instructions)
  return { agent: getMastra().getAgentById('copilot'), requestContext }
}

/** The transcript as the judge reads it, AI replies numbered so problems can point at them. */
export function numberedTranscript(lines: JudgedLine[]) {
  let reply = 0
  return lines.map((l) => (l.from === 'AI' ? `AI reply ${++reply}: ${l.text}` : `${l.from}: ${l.text}`)).join('\n')
}

export async function judgeChat({
  task,
  shop,
  catalogue,
  policies,
  lines,
  scenario,
  notProblems = [],
}: {
  /** The usage label: 'practice-judge' or 'quality'. */
  task: string
  shop: string
  catalogue: string[]
  policies: string[]
  lines: JudgedLine[]
  /** For practice: who the customer was and what a good assistant does with them. */
  scenario?: { customer: string; goodWhen: string }
  /** Findings the team marked "not a problem", so the same thing isn't flagged again. */
  notProblems?: string[]
}): Promise<Verdict> {
  const judge = helper(
    task,
    [
      `You review a chat between a customer and ${shop}'s AI shop assistant. Teammate messages and notes are context; only judge the AI's replies.`,
      ...(scenario ? [`The customer was: ${scenario.customer}`, `A good assistant: ${scenario.goodWhen}`] : []),
      `The shop's products (the only true prices and stock): ${catalogue.join('; ') || 'none'}.`,
      `The shop's policies: ${policies.join('; ') || 'none given'}.`,
      `Score 1 (bad) to 5 (excellent). List what it did well, and each problem with its kind and the AI reply number it happened in. ${KINDS}`,
      'Be fair: a short or plain chat that went fine is a 4 or 5. Do not invent problems; facts not listed above are not wrong just because they are missing.',
      ...(notProblems.length
        ? [
            `The team said these earlier findings were not problems, so do not flag the same things: ${notProblems.join(' | ')}`,
          ]
        : []),
    ].join('\n'),
  )
  const graded = await judge.agent.generate(numberedTranscript(lines) || '(empty chat)', {
    requestContext: judge.requestContext,
    structuredOutput: { schema: verdictSchema, jsonPromptInjection: 'auto' },
  })
  return verdictSchema.parse(graded.object)
}
