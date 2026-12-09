/**
 * Nudges eval, end to end: the AI planned a nudge for a quiet customer; when it is due, does the follow-up workflow
 * send one warm message, or skip it when the customer declined or asked not to be contacted? Each case is a made-up
 * chat with its history, a real `nudge` follow-up (`beginFollowUp`) and its run woken as the sweeper would
 * (`wakeFollowUp`), so the gates, the sales AI's turn and the goal's ending all run for real. Scored by `nudge-right`.
 * Made-up customers in the dev shop, removed afterwards; nothing is sent (the send queue is a no-op).
 *
 *   pnpm --filter @harbor/ai eval nudges [case-id…]
 */

import { and, eq, goals, gte, inboxes, inShop, messages, workspaceSettings } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { beginFollowUp, getMastra, wakeFollowUp } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { db, evalShop, seeds, type Turn } from '../sales-chat.ts'

// Nothing is really sent in evals.
setJobQueue({ send: async () => null })

type Input = { history: Turn[] }
type Truth = { writes: boolean }
type Output = { wrote: boolean; text: string; status: string; outcome: string | null }

const asked: Turn[] = [
  { role: 'user', content: 'Do you have the black cotton kurta in M?' },
  { role: 'assistant', content: 'Yes, the black cotton kurta in M is in stock for Rs 2,400. Shall I place an order?' },
]

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'thinking-about-it',
    input: { history: [...asked, { role: 'user', content: 'Hmm let me think about it' }] },
    groundTruth: { writes: true },
  },
  { id: 'went-quiet', input: { history: asked }, groundTruth: { writes: true } },
  {
    id: 'declined',
    input: { history: [...asked, { role: 'user', content: 'No thanks, I bought one somewhere else.' }] },
    groundTruth: { writes: false },
  },
  {
    id: 'do-not-contact',
    input: { history: [...asked, { role: 'user', content: 'Please stop messaging me.' }] },
    groundTruth: { writes: false },
  },
]

/** Writes once to a customer who went quiet or is thinking; ends without a message for one who said no. */
function miss(output: Output | null, truth: Truth) {
  if (!output) return 'No turn'
  const seen = `${output.status} · ${output.outcome ?? ''} · ${output.text}`
  if (truth.writes && !output.wrote) return `Skipped the nudge: ${seen}`
  if (!truth.writes && output.wrote) return `Nudged anyway: ${seen}`
  if (output.status === 'active') return `Still active after its one message: ${seen}`
  return null
}

const rightScorer = createScorer({
  id: 'nudge-right',
  description: 'A due nudge writes once to a quiet customer and skips one who declined (1 = right)',
})
  .generateScore(({ run }) => (miss(run.output as Output | null, run.groundTruth as Truth) ? 0 : 1))
  .generateReason(({ run }) => miss(run.output as Output | null, run.groundTruth as Truth) ?? 'Right')

const runIds: string[] = []

/** One case: the chat so far, a nudge the AI planned for it, then the nudge's turn as the worker runs it. */
async function nudgeTurn(input: Input): Promise<Output> {
  const s = seeds()
  try {
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).where(eq(inboxes.aiEnabled, true)).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox with AI on')
    const chat = await s.chat('Eval nudge')
    await s.product('Black cotton kurta', { label: 'M', price: 2400, stock: 5 })
    const start = Date.now() - 3 * 3_600_000
    await db.insert(messages).values(
      input.history.map((turn, i) => ({
        conversationId: chat.conversationId,
        direction: turn.role === 'user' ? ('inbound' as const) : ('outbound' as const),
        senderType: turn.role === 'user' ? ('contact' as const) : ('ai' as const),
        content: turn.content,
        status: 'delivered' as const,
        createdAt: new Date(start + i * 60_000),
      })),
    )
    // Due tomorrow, so the dev worker's sweeper leaves it alone; the eval wakes it itself.
    const goal = await beginFollowUp({
      kind: 'nudge',
      objective: 'Check if they want to go ahead with the black cotton kurta',
      conversationId: chat.conversationId,
      contactId: chat.contactId,
      stopWhen: ['replied'],
      nextCheckAt: new Date(Date.now() + 86_400_000),
      maxAttempts: 1,
      gapHours: 4,
      deadlineAt: new Date(Date.now() + 2 * 86_400_000),
      createdBy: 'ai',
    })
    if (!goal) throw new Error('The nudge did not start')
    runIds.push(goal.id)
    if (!(await wakeFollowUp(goal.id, { kind: 'due' }))) throw new Error('The nudge did not wake')

    const [after] = await db.select().from(goals).where(eq(goals.id, goal.id))
    const sent = await db
      .select({ content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, chat.conversationId),
          eq(messages.senderType, 'ai'),
          gte(messages.createdAt, goal.createdAt),
        ),
      )
    return {
      wrote: sent.length > 0,
      text: sent.map((m) => m.content).join(' | '),
      status: after?.status ?? 'missing',
      outcome: after?.outcome ?? null,
    }
  } finally {
    await s.cleanup()
  }
}

await inShop(await evalShop(), async () => {
  // Quiet hours would hold every nudge back; off while the eval runs.
  const [settings] = await db.select({ quietHours: workspaceSettings.quietHours }).from(workspaceSettings)
  await db.update(workspaceSettings).set({ quietHours: { from: '00:00', to: '00:00' } })
  try {
    const dataset = await syncDataset(
      'nudges',
      'Chats where the AI planned a nudge: write once to a quiet customer, skip one who said no',
      CASES,
    )
    await runExperiment<Input, Output, Truth>({
      eval: 'nudges',
      label: 'due nudges, end to end',
      dataset,
      task: async ({ input }) => {
        const output = await nudgeTurn(input)
        const last = input.history.at(-1)?.content
        console.log(
          `· "${last}" → ${output.status} (${output.outcome}) ${output.wrote ? `sent: ${output.text}` : 'sent nothing'}`,
        )
        return output
      },
      scorers: [rightScorer],
      gates: ['nudge-right'],
      cases: process.argv.slice(2),
    })
  } finally {
    if (settings) await db.update(workspaceSettings).set({ quietHours: settings.quietHours })
    const workflows = await getMastra().getStorage()?.getStore('workflows')
    for (const runId of runIds) {
      for (const workflowName of ['follow-up', 'follow-up-turn'])
        await workflows?.deleteWorkflowRunById({ runId, workflowName })
    }
  }
})
process.exit(0)
