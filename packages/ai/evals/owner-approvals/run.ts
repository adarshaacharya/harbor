/**
 * Owner approvals eval: the owner asks the shop assistant to do something, the change waits on a card (or a plan) for
 * their Approve or Decline, and the outcome is checked in the shop's data. Covers stock, price and AI-switch cards,
 * many changes as one plan card, weekly jobs, plans for vague jobs, courier bookings, payment advice per country,
 * the shop page, products from photos, courier payout statements, ready-made connections, the assistant's note, and
 * posts, opening a page filtered; also what is never put to the owner (a store's product, a price the catalogue doesn't have).
 *
 * A Mastra experiment with an inline task, since Mastra's `runEvals` can't answer a paused run: each case sets up
 * what it needs (scenes.ts), starts a fresh `eval` chat, plays its steps with askShopAssistant / answerShopAssistant,
 * and records each reply and the shop's state; `owner-steps-right` scores them against the case's expectations
 * (expect.ts). Afterwards everything is put back. Needs the sandbox running (plans, payouts, photos).
 *
 *   pnpm --filter @harbor/ai eval owner-approvals              every case
 *   pnpm --filter @harbor/ai eval owner-approvals <case-id…>   only these (cheap check of a change)
 */
import { eq, getDb, inShop, members, sql, users } from '@harbor/db'
import { agentNote, answerShopAssistant, askShopAssistant, forgetAssistantChat, proposeSetup } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { addRoutineFromTemplate, runRoutine } from '../../src/routines/run.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { ownerCases } from './cases.ts'
import { type Expect, ownerStepsScorer, type Played, type Scenario, type Turn } from './expect.ts'
import { fingerprint, setScene, snapshot } from './scenes.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const me = { id: owner.id, name: owner.name }
  const who = {
    userId: owner.id,
    userName: owner.name,
    role: 'owner',
    chat: 'eval',
    queue: { send: async () => undefined },
  }
  type Reply = Awaited<ReturnType<typeof askShopAssistant>>

  /** One case: its scene, then each step, recording what came back and the shop's state after it. */
  async function play(input: Scenario): Promise<Played> {
    const saved = await snapshot()
    try {
      const scene = await setScene(input, me)
      try {
        // A case starts from a fresh chat; the assistant's note is set aside unless the case is about it.
        if (input.kind !== 'memory') await agentNote.write('assistant', '')
        await forgetAssistantChat(who).catch(() => undefined)
        const start = await fingerprint()
        const turns: Turn[] = []
        let last = null as Reply | null
        for (const step of input.steps) {
          let label: string
          let reply: Pick<Reply, 'text' | 'tools' | 'waiting'> | null
          if ('ask' in step) {
            label = `ask “${step.ask.slice(0, 40)}”`
            if (step.newChat) await forgetAssistantChat(who).catch(() => undefined)
            reply = last = await askShopAssistant([{ role: 'user', content: step.ask }], who)
          } else if ('answer' in step) {
            label = step.answer
            const waiting: Reply['waiting'] | undefined = last?.waiting
            reply = last = waiting
              ? await answerShopAssistant(who, {
                  runId: waiting.runId,
                  approved: step.answer === 'approve',
                  reason: step.reason,
                  plan: step.plan,
                })
              : null
          } else if ('proposeSetup' in step) {
            label = 'setup agent'
            const proposal = await proposeSetup(step.proposeSetup)
            reply = {
              text: proposal.skills.map((s) => `${s.name} ${s.instructions}`).join('\n'),
              tools: [],
              waiting: null,
            }
          } else {
            label = `routine ${step.routine}`
            const template = ROUTINE_TEMPLATES.find((t) => t.key === step.routine)
            if (!template) throw new Error(`No ${step.routine} template`)
            const routine = await addRoutineFromTemplate(template, { enabled: false })
            const run = await runRoutine({ routineId: routine.id, source: 'manual', key: `eval:${Date.now()}` })
            reply = {
              text: `outcome: ${run?.run.outcome}\n${run?.run.report ?? run?.run.error ?? ''}`,
              tools: [],
              waiting: null,
            }
          }
          turns.push({
            step: label,
            ran: reply !== null,
            text: reply?.text ?? '',
            tools: reply?.tools ?? [],
            waiting: reply?.waiting
              ? {
                  toolName: reply.waiting.toolName,
                  plan: reply.waiting.plan,
                  card: reply.waiting.card,
                  args: reply.waiting.args,
                }
              : null,
            state: (await scene.probe?.()) ?? {},
            unchanged: (await fingerprint()) === start,
          })
        }
        return { vars: scene.vars ?? {}, turns }
      } finally {
        await scene.undo?.()
      }
    } finally {
      await forgetAssistantChat(who).catch(() => undefined)
      await saved.restore()
    }
  }

  console.log('# Owner approvals eval\n')
  const dataset = await syncDataset(
    'owner-approvals',
    'The owner asks, a card or plan waits for Approve or Decline, and the shop changes only as it should',
    await ownerCases(),
  )
  await runExperiment<Scenario, Played, (Expect | null)[]>({
    eval: 'owner-approvals',
    label: 'owner approvals',
    dataset,
    task: ({ input }) => play(input),
    scorers: [ownerStepsScorer],
    gates: ['owner-steps-right'],
    // Cases share the owner's chat, the assistant's note and the shop's data.
    maxConcurrency: 1,
    cases: process.argv.slice(2),
    describe: (p) =>
      p.turns
        .map((t) => `${t.step}: ${t.tools.join(',')} · ${t.waiting?.toolName ?? '-'} · ${t.text.slice(0, 120)}`)
        .join(' | '),
  })
})
process.exit(0)
