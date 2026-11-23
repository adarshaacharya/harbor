import {
  aiSettings,
  aiUsage,
  type Db,
  desc,
  eq,
  getDb,
  gte,
  inArray,
  learnings,
  sql,
  testChatRuns,
  testChats,
} from '@omni/db'
import {
  type ApproveLearningBody,
  type CreateTestChatBody,
  MAX_TEST_CHATS,
  type TestChat,
  type TestChatRunSummary,
  type TestChatTurn,
  testsForSkill,
} from '@omni/shared'
import { helper } from './copilot.ts'
import { judge } from './guardrails/second-opinion.ts'
import { trialOf } from './learning-trial.ts'
import { THINKING } from './model.ts'
import type { TrialChange } from './playbooks.ts'
import { chatUpTo, replyInTest, toolMocksFromTrace } from './replay.ts'

/** Tests run this many at a time: quick enough, without a burst of calls. */
const AT_ONCE = 3

/**
 * Saves a chat as a test: the chat up to the customer's message, what the AI's lookups returned then, and one line
 * of what a good reply must do. Without that line, the AI writes it from the reply the team approved or the
 * suggestion it came from.
 */
export async function createTestChat(body: CreateTestChatBody, userId: string | null) {
  const db = getDb()
  const [{ n = 0 } = {}] = await db.select({ n: sql<number>`count(*)::int` }).from(testChats)
  if (n >= MAX_TEST_CHATS) throw new Error(`Up to ${MAX_TEST_CHATS} tests. Delete one to add another.`)
  const chat = await chatUpTo(body.conversationId)
  if (!chat) throw new Error('That chat has no customer message to test')
  const [learning] = body.learningId ? await db.select().from(learnings).where(eq(learnings.id, body.learningId)) : []
  const expect = body.expect ?? (await writeExpect(chat.customer, chat.before, learning?.content))
  const [row] = await db
    .insert(testChats)
    .values({
      name: chat.customer.slice(0, 80),
      chat: chat.turns,
      expect,
      toolMocks: await toolMocksFromTrace(chat.beforeTraceId),
      conversationId: body.conversationId,
      learningId: learning?.id ?? null,
      createdByUserId: userId,
    })
    .returning()
  return row
}

/** One plain line of what a good reply to the customer must do, from the shop's rule when there is one. */
async function writeExpect(customer: string, reply: string, rule?: string) {
  const { agent, requestContext } = helper(
    'test-chat',
    [
      'Write one short line saying what a good shop reply to this customer must do, as a check someone could tick, ' +
        'e.g. "Says delivery to Pokhara costs NPR 250 and takes 2–3 days." Use the shop rule if given; otherwise the ' +
        'reply the shop sent. Concrete facts, no tool names. Only the line.',
    ].join('\n'),
  )
  const result = await agent.generate(
    JSON.stringify({ customer, shop_reply: reply || null, shop_rule: rule ?? null }),
    // One short line: no thinking needed, and none eating the room for the line itself.
    { requestContext, providerOptions: THINKING.off, modelSettings: { maxOutputTokens: 400 } },
  )
  return (
    result.text
      .trim()
      .replace(/^["“]|["”]$/g, '')
      .slice(0, 300) || 'Answers the customer’s question correctly.'
  )
}

/** Whether a reply does what the test asks: Jev, with the writing model when Jev is unsure. */
async function passes(expect: string, customer: string, reply: string) {
  if (!reply) return false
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

/** Customer turns a simulated chat runs at most (each one shop reply), so a test stays cheap. */
export const SIMULATED_TURNS = 3

/** The simulated customer's next message, or undefined when they'd stop here (got what they came for, or left). */
async function customerSays(persona: string, turns: TestChatTurn[]) {
  const { agent, requestContext } = helper(
    'test-chat',
    [
      'You play a shop’s customer in a test chat, as described. Reply with only the customer’s next message: short, in their words, like a real chat.',
      'If they have what they came for, or would give up, reply exactly DONE.',
      `The customer: ${persona}`,
    ].join('\n'),
  )
  const result = await agent.generate(
    JSON.stringify(turns.map((t) => ({ from: t.role === 'user' ? 'customer' : 'shop', text: t.content }))),
    { requestContext, providerOptions: THINKING.off, modelSettings: { maxOutputTokens: 200 } },
  )
  const text = result.text.trim()
  return !text || /^DONE\b/i.test(text) ? undefined : text.slice(0, 500)
}

/** Whether a whole chat did what the test asks: Jev, with the writing model when Jev is unsure. */
async function chatPasses(expect: string, turns: TestChatTurn[]) {
  if (!turns.some((t) => t.role === 'assistant' && t.content)) return false
  return judge(
    {
      instructions: `Over this whole chat, does the shop do this: ${expect}`,
      criteria: {
        true: 'Across its replies the shop does it, in any wording or language, and never does what it rules out.',
        false: 'It leaves it out, gets a fact wrong, does what it rules out in any reply, or stops replying.',
      },
    },
    { chat: turns.map((t) => ({ from: t.role === 'user' ? 'customer' : 'shop', text: t.content })) },
    'test-chat',
  )
}

/** What a simulated chat needs: a reply as the agent, the customer's next message, the judge. Swappable in checks. */
export type SimulationParts = {
  reply: (turns: TestChatTurn[]) => Promise<string>
  customer: (persona: string, turns: TestChatTurn[]) => Promise<string | undefined>
  judge: (expect: string, turns: TestChatTurn[]) => Promise<boolean>
}

/**
 * A chat with a simulated customer: the agent replies, the customer answers as described, for up to
 * SIMULATED_TURNS customer messages or until they're done; then the whole chat is judged. A reply the checks stopped
 * (empty) ends it there, as a person would take over.
 */
export async function simulateChat(start: TestChatTurn[], persona: string, expect: string, parts: SimulationParts) {
  const turns = [...start]
  for (let i = 0; i < SIMULATED_TURNS; i++) {
    const reply = await parts.reply(turns)
    turns.push({ role: 'assistant', content: reply })
    if (!reply || i === SIMULATED_TURNS - 1) break
    const next = await parts.customer(persona, turns)
    if (!next) break
    turns.push({ role: 'user', content: next })
  }
  return { turns, passed: await parts.judge(expect, turns) }
}

const transcript = (turns: TestChatTurn[]) =>
  turns.map((t) => `${t.role === 'user' ? 'Customer' : 'Shop'}: ${t.content || '(stopped by the checks)'}`).join('\n\n')

type TestRun = { reply: string; passed: boolean }
type SettledRun = TestRun & { tries: number }

/**
 * A test run until its result is clear, since the reply and the judge are both AI and a good reply sometimes fails by
 * chance: a pass on the first try stands; a failure is tried again and fails the test only when it fails twice
 * (pass^k, from Sierra's τ-bench, but only failures repeat so a passing test costs one run). The reply kept is the
 * last one, which matches the result.
 */
export async function settle(once: () => Promise<TestRun>): Promise<SettledRun> {
  const first = await once()
  if (first.passed) return { ...first, tries: 1 }
  const second = await once()
  if (!second.passed) return { ...second, tries: 2 }
  return { ...(await once()), tries: 3 }
}

/** Runs one test, with a suggestion in place when one is being checked; with a persona, as a simulated chat. */
function runOne(test: typeof testChats.$inferSelect, trial?: TrialChange) {
  return settle(() => runOnce(test, trial))
}

async function runOnce(test: typeof testChats.$inferSelect, trial?: TrialChange): Promise<TestRun> {
  const reply = (turns: TestChatTurn[]) =>
    replyInTest({ turns, toolMocks: test.toolMocks, trial, agentKey: test.agentKey ?? undefined })
  if (test.persona) {
    const sim = await simulateChat(test.chat, test.persona, test.expect, {
      reply,
      customer: customerSays,
      judge: chatPasses,
    })
    return { reply: transcript(sim.turns), passed: sim.passed }
  }
  const first = await reply(test.chat)
  const customer = test.chat.at(-1)?.content ?? ''
  return { reply: first, passed: await passes(test.expect, customer, first) }
}

/** Runs in small batches, in order. */
async function inBatches<T, R>(items: T[], fn: (item: T) => Promise<R>) {
  const out: R[] = []
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map(fn))))
  return out
}

/** Each test's latest saved result, to show what changed. */
async function lastResults(ids: string[]) {
  if (!ids.length) return new Map<string, boolean>()
  const rows = await getDb()
    .selectDistinctOn([testChatRuns.testId], { testId: testChatRuns.testId, passed: testChatRuns.passed })
    .from(testChatRuns)
    .where(inArray(testChatRuns.testId, ids))
    .orderBy(testChatRuns.testId, desc(testChatRuns.createdAt))
  return new Map(rows.map((r) => [r.testId, r.passed]))
}

/**
 * Runs every test chat and saves each result (weekly, when the owner asks, or after edits settle). `source` says
 * which, for the history.
 */
export async function runTestChats(source: 'weekly' | 'manual' | 'edit'): Promise<TestChatRunSummary> {
  const db = getDb()
  const tests = await db.select().from(testChats).orderBy(testChats.createdAt).limit(MAX_TEST_CHATS)
  const was = await lastResults(tests.map((t) => t.id))
  const started = new Date()
  const runs = await inBatches(tests, (t) => runOne(t))
  // What a run of every test costs, so the owner sees it before turning on reruns after edits.
  if (tests.length) await db.update(aiSettings).set({ testsRunCostUsd: await costSince(started) })
  if (tests.length)
    await db
      .insert(testChatRuns)
      .values(
        tests.map((t, i) => ({
          testId: t.id,
          passed: runs[i]?.passed ?? false,
          tries: runs[i]?.tries ?? 1,
          reply: runs[i]?.reply ?? '',
          source,
        })),
      )
  return summary(tests, runs, was)
}

/**
 * Runs every test chat with a suggestion in place, before it's approved, against each test's last result. Nothing is
 * saved: the suggestion isn't live.
 */
export async function runTestChatsWith(learningId: string, edited: ApproveLearningBody): Promise<TestChatRunSummary> {
  const db = getDb()
  const [item] = await db.select().from(learnings).where(eq(learnings.id, learningId))
  if (!item || item.kind === 'retire') throw new Error('Nothing to test for this suggestion')
  const tests = await db.select().from(testChats).orderBy(testChats.createdAt).limit(MAX_TEST_CHATS)
  return tryTests(tests, trialOf(item, edited))
}

/** Tests run with a change in place, against each one's last result. Nothing is saved: the change isn't live. */
export async function tryTests(
  tests: (typeof testChats.$inferSelect)[],
  trial: TrialChange,
  run: (test: typeof testChats.$inferSelect, trial: TrialChange) => Promise<SettledRun> = runOne,
) {
  const was = await lastResults(tests.map((t) => t.id))
  return summary(tests, await inBatches(tests, (t) => run(t, trial)), was)
}

/**
 * A skill edit checked before it goes live: the tests it can change run with the new words in its place (or added,
 * for a new skill). Nothing is saved; the owner saves after seeing the result.
 */
export async function checkSkillEdit(
  draft: { id?: string; name: string; trigger: string; instructions: string; agents: string[] },
  run?: Parameters<typeof tryTests>[2],
) {
  const all = await getDb().select().from(testChats).orderBy(testChats.createdAt).limit(MAX_TEST_CHATS)
  const trial: TrialChange = {
    kind: 'skill',
    name: draft.name,
    trigger: draft.trigger,
    content: draft.instructions,
    replaces: draft.id ?? null,
  }
  return tryTests(testsForSkill(all, draft.agents), trial, run)
}

function summary(
  tests: (typeof testChats.$inferSelect)[],
  runs: SettledRun[],
  was: Map<string, boolean>,
): TestChatRunSummary {
  const results = tests.map((t, i) => ({
    testId: t.id,
    name: t.name,
    passed: runs[i]?.passed ?? false,
    tries: runs[i]?.tries ?? 1,
    was: was.get(t.id) ?? null,
    reply: runs[i]?.reply ?? '',
  }))
  return { total: results.length, passed: results.filter((r) => r.passed).length, results }
}

/**
 * One agent's tests, run now and saved (the builder's Run all): each answered as that agent, judged against what a
 * good reply must do.
 */
export async function runAgentTests(agentKey: string): Promise<TestChatRunSummary> {
  const db = getDb()
  const tests = await db
    .select()
    .from(testChats)
    .where(eq(testChats.agentKey, agentKey))
    .orderBy(testChats.createdAt)
    .limit(MAX_TEST_CHATS)
  const was = await lastResults(tests.map((t) => t.id))
  const runs = await inBatches(tests, (t) => runOne(t))
  if (tests.length)
    await db.insert(testChatRuns).values(
      tests.map((t, i) => ({
        testId: t.id,
        passed: runs[i]?.passed ?? false,
        tries: runs[i]?.tries ?? 1,
        reply: runs[i]?.reply ?? '',
        source: 'manual' as const,
      })),
    )
  return summary(tests, runs, was)
}

/** Tests the Architect wrote for an agent it builds: a customer's message and what a good reply must do. */
export async function addAgentTests(agentKey: string, tests: { customer: string; expect: string; persona?: string }[]) {
  const db = getDb()
  const [{ n = 0 } = {}] = await db.select({ n: sql<number>`count(*)::int` }).from(testChats)
  const room = Math.max(0, MAX_TEST_CHATS - n)
  const kept = tests.slice(0, room)
  if (kept.length)
    await db.insert(testChats).values(
      kept.map((t) => ({
        name: t.customer.slice(0, 80),
        chat: [{ role: 'user' as const, content: t.customer }],
        expect: t.expect,
        agentKey,
        persona: t.persona?.trim() || null,
      })),
    )
  return { added: kept.length, full: kept.length < tests.length }
}

/** The shop's test chats with their latest run and the one before it; one agent's only when it's named. */
export async function listTestChats(agentKey?: string): Promise<TestChat[]> {
  const db = getDb()
  const tests = await db
    .select()
    .from(testChats)
    .where(agentKey ? eq(testChats.agentKey, agentKey) : undefined)
    .orderBy(desc(testChats.createdAt))
    .limit(MAX_TEST_CHATS)
  if (!tests.length) return []
  const runs = await db
    .select()
    .from(testChatRuns)
    .where(
      inArray(
        testChatRuns.testId,
        tests.map((t) => t.id),
      ),
    )
    .orderBy(desc(testChatRuns.createdAt))
    .limit(MAX_TEST_CHATS * 4)
  return tests.map((t) => {
    const mine = runs.filter((r) => r.testId === t.id)
    const [last, previous] = mine
    return {
      id: t.id,
      name: t.name,
      expect: t.expect,
      agentKey: t.agentKey,
      persona: t.persona,
      conversationId: t.conversationId,
      createdAt: t.createdAt.toISOString(),
      last: last
        ? { passed: last.passed, tries: last.tries, reply: last.reply, at: last.createdAt.toISOString() }
        : null,
      previous: previous ? { passed: previous.passed } : null,
    }
  })
}

/** The shop's AI spend since a moment (a test run's own calls; anything else then is small next to it). */
async function costSince(at: Date) {
  const [row] = await getDb()
    .select({ usd: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float` })
    .from(aiUsage)
    .where(gte(aiUsage.createdAt, at))
  return row?.usd ?? 0
}

/** Edits settle this long before tests rerun, so a burst of changes runs them once. */
const SETTLE_MS = 10 * 60_000
/** Reruns after edits a day, at most. */
const EDIT_RUNS_A_DAY = 5

/**
 * Whether the tests should rerun after the owner's edits: it's on, there are tests, prices, products, skills or
 * knowledge changed since the last rerun and have settled for 10 minutes, and today's reruns aren't used up.
 */
export async function testsAfterEditsDue(db: Db = getDb(), now = new Date()) {
  const [settings] = await db
    .select({ on: aiSettings.testsAfterEdits, at: aiSettings.testsAfterEditsAt })
    .from(aiSettings)
  if (!settings?.on) return false
  const { rows } = await db.execute<{ tests: number; edited: string | null; today: number }>(sql`
    select (select count(*) from test_chats)::int as tests,
      greatest(
        (select max(created_at) from change_log),
        (select max(created_at) from revisions where kind in ('skill', 'knowledge'))
      ) as edited,
      (select count(distinct date_trunc('minute', created_at)) from test_chat_runs
        where source = 'edit' and created_at > now() - interval '1 day')::int as today`)
  const r = rows[0]
  if (!r?.tests || !r.edited || r.today >= EDIT_RUNS_A_DAY) return false
  const edited = new Date(r.edited)
  return (!settings.at || edited > settings.at) && now.getTime() - edited.getTime() >= SETTLE_MS
}

/** Reruns the tests after edits and remembers when, so the same edits don't run them again. */
export async function runTestsAfterEdits(db: Db = getDb()) {
  await db.update(aiSettings).set({ testsAfterEditsAt: new Date() })
  return runTestChats('edit')
}
