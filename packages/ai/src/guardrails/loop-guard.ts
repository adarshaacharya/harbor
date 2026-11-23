import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors'
import { stable } from '../stable.ts'

/** The same lookup this many times in one reply gets a nudge; once more and the chat goes to a person. */
const NUDGE_AT = 3
const STOP_AT = 4

/** A step's tool call: the AI SDK's shape inside a run (toolName, input), or Mastra's chunk shape (under payload). */
type Call = { toolName?: string; input?: unknown; payload?: { toolName?: string; args?: unknown } }

/**
 * Stops the AI repeating itself within one reply (OpenHands' stuck detector, Fin's loop handover): the same tool
 * with the same input a third time gets one nudge to use what it has; a fourth time ends the run, and the worker
 * hands the chat to a person as "stuck" instead of the customer getting a cut-off reply. Plain counting, no AI.
 */
export class LoopGuard implements Processor<'loop-guard'> {
  readonly id = 'loop-guard'
  readonly name = 'Loop guard'

  async processInputStep({ steps, systemMessages, state, abort }: ProcessInputStepArgs) {
    const counts = new Map<string, { tool: string; n: number }>()
    for (const step of steps)
      for (const call of (step.toolCalls ?? []) as Call[]) {
        const tool = call.toolName ?? call.payload?.toolName
        if (!tool) continue
        const key = `${tool}:${stable(call.input ?? call.payload?.args ?? {})}`
        counts.set(key, { tool, n: (counts.get(key)?.n ?? 0) + 1 })
      }
    const worst = [...counts.values()].sort((a, b) => b.n - a.n)[0]
    if (!worst || worst.n < NUDGE_AT) return {}
    if (worst.n >= STOP_AT)
      abort(`The AI got stuck repeating the same ${worst.tool} lookup ${worst.n} times.`, { metadata: { stuck: true } })
    if (state.nudged) return {}
    state.nudged = true
    return {
      systemMessages: [
        ...systemMessages,
        {
          role: 'system' as const,
          content: `You already ran ${worst.tool} with the same input ${worst.n} times and have its result. Don't run it again: answer from what you have, ask the customer one short question, or hand over to a person.`,
        },
      ],
    }
  }
}

type Turn = { role: 'user' | 'assistant'; content: string }

/**
 * Whether a chat is going in circles: the AI has answered the customer twice in a row and Jev (or the writing model,
 * when Jev is unsure) judges it is repeating itself without moving the customer forward. Asked only in that case,
 * so most messages cost nothing extra.
 */
export async function goingInCircles(history: Turn[]) {
  const tail = history.slice(-5)
  const shape = tail.map((t) => t.role).join(',')
  if (shape !== 'user,assistant,user,assistant,user') return false
  // Loaded on use: the second-opinion helper reaches the agents, which load this guard.
  const { judge } = await import('./second-opinion.ts')
  return judge(
    {
      instructions: 'Is the shop going in circles with this customer, repeating itself without helping them further?',
      criteria: {
        true: 'The shop’s last two replies say much the same thing (for example "let me check" or the same question again) while the customer keeps asking for the same thing.',
        false: 'The shop moved the chat forward: answered, asked something new, or the customer changed topic.',
      },
    },
    { chat: tail.map((t) => `${t.role === 'user' ? 'Customer' : 'Shop'}: ${t.content.slice(0, 400)}`) },
    'loop-guard',
  ).catch(() => false)
}
