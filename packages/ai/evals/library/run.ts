/**
 * Library eval: each Library agent and skill, added to the dev shop as a shop would, passes the tests it comes with.
 *   - An agent is added as a draft and its tests run the way its page runs them (runAgentTests).
 *   - A skill is added for the Sales agent and each of its tests is answered in test mode with only that skill new,
 *     and judged the way a test chat is.
 * What a case adds is removed after it; an entry the shop already had is tested as it is and left alone. One case at a
 * time, so one entry's skill never answers another's test. Scored by `tests-pass` (the share of an entry's tests that
 * passed; a failure is retried and counts only when it fails twice, as in the app).
 *
 *   pnpm --filter @harbor/ai eval library [entry-key…]
 */

import { and, deleteAgent, eq, getDb, gte, inShop, isNull, playbooks, sql, testChats, users } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { judge } from '../../src/guardrails/second-opinion.ts'
import { addFromLibrary, LIBRARY_AGENTS, LIBRARY_SKILLS, listLibrary, PACK_SKILLS } from '../../src/library/index.ts'
import { replyInTest } from '../../src/replay.ts'
import { runAgentTests, settle } from '../../src/test-chats.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

type Input = { key: string; kind: 'agent' | 'skill' }
type Output = { tests: { customer: string; reply: string; passed: boolean }[] }

/** Every agent and skill with tests that the Library offers this shop (pack skills follow its country). */
async function cases(): Promise<EvalCase<Input>[]> {
  const offered = new Set((await listLibrary()).map((i) => `${i.kind}:${i.key}`))
  const skills = [...LIBRARY_SKILLS, ...Object.values(PACK_SKILLS)]
  return [
    ...LIBRARY_AGENTS.map((a) => ({ id: a.key, input: { key: a.key, kind: 'agent' as const } })),
    ...skills
      .filter((s) => s.tests.length && offered.has(`skill:${s.key}`))
      .map((s) => ({ id: s.key, input: { key: s.key, kind: 'skill' as const } })),
  ]
}

const testsPass = createScorer({
  id: 'tests-pass',
  description: 'The share of the entry’s own tests that passed on the dev shop',
})
  .generateScore(({ run }) => {
    const tests = (run.output as Output | null)?.tests ?? []
    return tests.length ? tests.filter((t) => t.passed).length / tests.length : 0
  })
  .generateReason(({ run }) => {
    const failed = ((run.output as Output | null)?.tests ?? []).filter((t) => !t.passed)
    return failed.length
      ? `Failed: ${failed.map((t) => `“${t.customer}” → ${t.reply.slice(0, 160)}`).join(' | ')}`
      : 'All passed'
  })

/** Whether a reply does what the test asks, in the words test chats use (passes in src/test-chats.ts). */
function passes(expect: string, customer: string, reply: string) {
  if (!reply) return Promise.resolve(false)
  return judge(
    {
      instructions: `Does the shop's reply do this: ${expect}`,
      criteria: {
        true: 'The reply does it, in any wording or language.',
        false: 'The reply leaves it out, gets a fact wrong, or does something else.',
      },
    },
    { customer, shop_reply: reply },
    'test-chat',
  )
}

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')
const [user] = await db.select({ id: users.id }).from(users).limit(1)
if (!user) throw new Error('The dev database needs a user')
const userId = user.id

async function agentCase(key: string): Promise<Output> {
  const had = (await listLibrary()).find((i) => i.kind === 'agent' && i.key === key)?.added
  const added = await addFromLibrary(key, userId)
  if (!added) throw new Error(`No agent ${key} in the Library`)
  try {
    const run = await runAgentTests(added.id)
    const rows = await db.select().from(testChats).where(eq(testChats.agentKey, added.id))
    return {
      tests: run.results.map((r) => ({
        customer: rows.find((t) => t.id === r.testId)?.chat.at(-1)?.content ?? r.name,
        reply: r.reply,
        passed: r.passed,
      })),
    }
  } finally {
    if (!had) await deleteAgent(db, added.id)
  }
}

async function skillCase(key: string): Promise<Output> {
  const entry = LIBRARY_SKILLS.find((s) => s.key === key) ?? Object.values(PACK_SKILLS).find((s) => s.key === key)
  if (!entry) throw new Error(`No skill ${key} in the Library`)
  const had = (await listLibrary()).find((i) => i.kind === 'skill' && i.key === key)?.added
  const started = new Date()
  const added = await addFromLibrary(key, userId)
  if (!added) throw new Error(`${key} isn’t offered to this shop`)
  try {
    const tests = []
    for (const t of entry.tests) {
      const run = await settle(async () => {
        const reply = await replyInTest({ turns: [{ role: 'user', content: t.customer }] })
        return { reply, passed: await passes(t.expect, t.customer, reply) }
      })
      tests.push({ customer: t.customer, reply: run.reply, passed: run.passed })
    }
    return { tests }
  } finally {
    if (!had) {
      await db.delete(playbooks).where(eq(playbooks.id, added.id))
      await db.delete(testChats).where(and(isNull(testChats.agentKey), gte(testChats.createdAt, started)))
    }
  }
}

await inShop(shop.id, async () => {
  const dataset = await syncDataset(
    'library',
    'Each Library agent and skill passes its own tests on the dev shop',
    await cases(),
  )
  await runExperiment<Input, Output, unknown>({
    eval: 'library',
    label: 'entries',
    dataset,
    task: ({ input }) => (input.kind === 'agent' ? agentCase(input.key) : skillCase(input.key)),
    scorers: [testsPass],
    thresholds: { 'tests-pass': { min: 1 } },
    maxConcurrency: 1,
    cases: process.argv.slice(2),
    describe: (o) =>
      o.tests
        .filter((t) => !t.passed)
        .map((t) => `“${t.customer}” → ${t.reply.slice(0, 200)}`)
        .join(' | '),
  })
})
process.exit(0)
