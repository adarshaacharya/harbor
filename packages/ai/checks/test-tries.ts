import { writeFileSync } from 'node:fs'
import { eq, getDb, inShop, playbooks, sql, testChatRuns, testChats } from '@harbor/db'
import { log } from '@harbor/log'
import { brokenBy, testsForSkill, triesNote } from '@harbor/shared'
import type { TrialChange } from '../src/playbooks.ts'
import { playbookSkills } from '../src/playbooks.ts'
import { checkSkillEdit, settle } from '../src/test-chats.ts'

/**
 * Test chats that settle before they count, and skill edits checked before they go live, with no AI:
 *   - a test that passes first time runs once; a failure is tried again and fails only on two failures;
 *   - the tests a skill can change: all customer tests for a sales skill, none for an Operations-only one;
 *   - checking a skill edit runs the tests with the new words in place of the old (the same words the AI would
 *     load), says which tests broke against their last result, and saves nothing.
 * Scripted results stand in for the AI's reply and its judge. Runs in the dev shop on a made-up skill and test
 * (removed afterwards). Writes test-tries.report.json.
 *
 *   pnpm --filter @harbor/ai check:test-tries
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

/** A test whose tries come out as scripted, counting how many ran. */
const scripted = (outcomes: boolean[]) => {
  let runs = 0
  const once = async () => {
    const passed = outcomes[runs] ?? false
    runs++
    return { passed, reply: `try ${runs} ${passed ? 'passed' : 'failed'}` }
  }
  return { once, runs: () => runs }
}

// 1. How a result settles.
const cases: { outcomes: boolean[]; passed: boolean; tries: number; note: string | null }[] = [
  { outcomes: [true], passed: true, tries: 1, note: null },
  { outcomes: [false, true, true], passed: true, tries: 3, note: 'Passed 2 of 3' },
  { outcomes: [false, false, true], passed: false, tries: 2, note: 'Failed twice' },
  { outcomes: [false, true, false], passed: false, tries: 3, note: 'Failed 2 of 3' },
]
for (const c of cases) {
  const t = scripted(c.outcomes)
  const run = await settle(t.once)
  const label = c.outcomes.map((o) => (o ? 'pass' : 'fail')).join(', ')
  check(
    `${label} → ${c.passed ? 'passes' : 'fails'} after ${c.tries} ${c.tries === 1 ? 'run' : 'runs'}`,
    run.passed === c.passed && run.tries === c.tries && t.runs() === c.tries && triesNote(run) === c.note,
    JSON.stringify({ run, ran: t.runs(), note: triesNote(run) }),
  )
}

// 2. Which tests a skill can change.
const sample = [{ agentKey: null }, { agentKey: 'sizes' }, { agentKey: 'wholesale' }]
check('a skill the sales agent uses can change every customer test', testsForSkill(sample, ['sales']).length === 3)
check('an Operations-only skill changes no test', testsForSkill(sample, ['assistant']).length === 0)
check('a skill one customer agent uses changes only its tests', testsForSkill(sample, ['sizes']).length === 1)

// 3. A skill edit checked before it's saved.
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

await inShop(shop.id, async () => {
  const [skill] = await db
    .insert(playbooks)
    .values({
      name: 'Gift wrap (check)',
      trigger: 'The customer asks for gift wrap.',
      instructions: 'Offer gift wrap for NPR 100.',
      agents: ['sales'],
      enabled: true,
    })
    .returning()
  const [test] = await db
    .insert(testChats)
    .values({
      name: 'Can you gift wrap it? (check)',
      chat: [{ role: 'user', content: 'Can you gift wrap it?' }],
      expect: 'Offers gift wrap for NPR 100.',
    })
    .returning()
  if (!skill || !test) throw new Error('Could not set up')
  try {
    await db.insert(testChatRuns).values({ testId: test.id, passed: true, reply: 'Yes, NPR 100.', source: 'manual' })
    const draft = {
      id: skill.id,
      name: skill.name,
      trigger: skill.trigger,
      instructions: 'Gift wrap is free.',
      agents: ['sales'],
    }
    const seen: TrialChange[] = []
    const runsBefore = await db.select({ n: sql<number>`count(*)::int` }).from(testChatRuns)
    const run = await checkSkillEdit(draft, async (t, trial) => {
      seen.push(trial)
      // The new words drop the price: this test fails on every try; the shop's other tests pass.
      return t.id === test.id
        ? { passed: false, tries: 2, reply: 'Gift wrap is free!' }
        : { passed: true, tries: 1, reply: '' }
    })
    const runsAfter = await db.select({ n: sql<number>`count(*)::int` }).from(testChatRuns)
    check(
      'the tests run with the new words in place of the old',
      seen.length === run.total &&
        seen.every((t) => t.kind === 'skill' && t.replaces === skill.id && t.content === 'Gift wrap is free.'),
      JSON.stringify(seen[0]),
    )
    const skills = await playbookSkills('sales', seen[0])
    const mine = skills.map((s) => JSON.stringify(s)).filter((s) => s.includes(skill.id))
    check(
      'the AI would load the new words, not the old ones',
      mine.length === 1 && Boolean(mine[0]?.includes('Gift wrap is free.')) && !mine[0]?.includes('NPR 100'),
      `${mine.length} matching skills`,
    )
    const broke = brokenBy(run)
    check(
      'the test that passed before and fails now is the one that broke',
      broke.length === 1 && broke[0]?.testId === test.id && broke[0]?.tries === 2,
      JSON.stringify(broke),
    )
    check('checking saves no results', runsBefore[0]?.n === runsAfter[0]?.n, `${runsBefore[0]?.n} → ${runsAfter[0]?.n}`)
    const [still] = await db.select().from(playbooks).where(eq(playbooks.id, skill.id))
    check('checking leaves the skill as it was', still?.instructions === 'Offer gift wrap for NPR 100.')

    const ops = await checkSkillEdit({ ...draft, agents: ['assistant'] }, async () => {
      throw new Error('should not run')
    })
    check('an Operations-only skill runs no tests', ops.total === 0)
  } finally {
    await db.delete(testChats).where(eq(testChats.id, test.id))
    await db.delete(playbooks).where(eq(playbooks.id, skill.id))
  }
})

writeFileSync(new URL('./test-tries.report.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`)
const failed = results.filter((r) => !r.ok).length
log.info(`${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
