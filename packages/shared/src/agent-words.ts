import { z } from 'zod'

/**
 * What an agent does, in the owner's words, as two lists rather than one block of text: the steps it follows in
 * order, and when it hands the chat to the team (customer agents). Each is one line, edited on its own, so a reply
 * can say which step it followed.
 */
export const MAX_AGENT_STEPS = 20
export const MAX_HAND_OVERS = 10

const agentLine = z.string().trim().min(2, 'Write a few words').max(500)
export const agentSteps = z.array(agentLine).max(MAX_AGENT_STEPS, `Up to ${MAX_AGENT_STEPS} steps`)
export const agentHandOver = z.array(agentLine).max(MAX_HAND_OVERS, `Up to ${MAX_HAND_OVERS} reasons`)

export type AgentWords = { steps: string[]; handOver: string[] }

/** The steps numbered and the hand-over reasons as bullets, as the AI reads them; empty when there are none. */
export function agentWordsText({ steps, handOver }: AgentWords) {
  return [
    steps.map((s, i) => `${i + 1}. ${s}`).join('\n'),
    handOver.length ? `Hand the chat to the team when:\n${handOver.map((r) => `- ${r}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Which of an agent's steps a Try it reply followed, and the hand-over reason it went by, both 1-based as the page
 * numbers them. Sent with the reply as a `data-followed` part.
 */
export type Followed = { steps: number[]; handOver: number | null }
