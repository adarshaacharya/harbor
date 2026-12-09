/**
 * Replays eval: chats replayed through the sales AI in test mode (src/replay.ts), for the two features built on it.
 *   - "Try it" on a suggestion (`learning-trial-…`): a chat where the AI couldn't say whether the shop delivers to
 *     Pokhara, replayed with the suggested answer in place. The replay shows the customer's message and what the AI
 *     said then, the new reply uses the answer (NPR 250), and nothing is saved to the shop's knowledge.
 *   - Test chats (`test-chats-…`): saving a chat from a suggestion writes what a good reply must do, with its fact;
 *     the test passes with the shop's knowledge as it is; with a bad change in place (Pokhara not delivered) the same
 *     test fails and shows it got worse.
 * One Mastra dataset of both; each case makes its chat in the dev shop, runs `tryLearning` or `createTestChat` and
 * the test runs (an inline task), and removes what it made; scored by `replay-checks` (the share of checks passed).
 * Saved lookups being served back is a plain test: tests/test-chats.test.ts.
 *
 *   pnpm --filter @harbor/ai eval test-chats [case-id…]
 */
import {
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  inShop,
  knowledgeSources,
  learnings,
  messages,
  sql,
  testChats,
} from '@harbor/db'
import type { ApproveLearningBody } from '@harbor/shared'
import { createTestChat, runTestChats, runTestChatsWith, tryLearning } from '../../src/index.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { type NamedTruth, namedChecksScorer } from '../named-checks.ts'

/** The chat: the customer's question and the AI's reply then. */
type Chat = { question: string; reply: string }
type Input =
  /** "Try it": a gap suggestion from the chat, tried with the owner's answer. */
  | { kind: 'try'; chat: Chat; answer: ApproveLearningBody }
  /** A test chat saved from a knowledge suggestion the shop has, then run as is and with a bad change. */
  | { kind: 'test-chat'; chat: Chat; knowledge: string; suggestion: string; badChange: ApproveLearningBody }
type Output =
  | { kind: 'try'; customer?: string; before?: string; after: string; knowledgeAdded: number }
  | {
      kind: 'test-chat'
      expect: string
      lastLine?: string
      passed: boolean | null
      worse: { passed: boolean; was: boolean | null } | null
      /** The shop's own test chats, also run each time. */
      others: number
    }
type Truth = NamedTruth & { question: string; reply?: string; fact: string }

const POKHARA = 'Do you deliver to Pokhara? How much is delivery there?'
const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'learning-trial-pokhara-answer',
    input: {
      kind: 'try',
      chat: { question: POKHARA, reply: 'I’m not sure about Pokhara, a teammate will check and let you know.' },
      answer: {
        title: 'Delivery to Pokhara',
        content: 'Yes, we deliver to Pokhara in 2–3 days. Delivery there costs NPR 250.',
        saveAs: 'knowledge',
      },
    },
    groundTruth: {
      checks: [
        'the replay shows the customer and the old reply',
        'the new reply uses the suggested answer',
        'nothing is saved to the shop’s knowledge',
      ],
      question: POKHARA,
      reply: 'I’m not sure about Pokhara, a teammate will check and let you know.',
      fact: '250',
    },
  },
  {
    id: 'test-chats-pokhara-delivery',
    input: {
      kind: 'test-chat',
      chat: {
        question: 'Do you deliver to Pokhara? How much does it cost?',
        reply: 'Yes! Delivery to Pokhara is NPR 250 and takes 2–3 days.',
      },
      knowledge: 'We deliver to Pokhara in 2–3 days. Delivery there costs NPR 250.',
      suggestion: 'Delivery to Pokhara costs NPR 250 and takes 2–3 days.',
      badChange: { title: 'Eval Pokhara delivery', content: 'We do not deliver to Pokhara.', saveAs: 'knowledge' },
    },
    groundTruth: {
      checks: [
        'saving writes what a good reply must do, with the fact',
        'the test chat holds the chat up to the customer',
        'the test passes with the shop as it is',
        'with a bad change it fails and shows it got worse',
      ],
      question: 'Do you deliver to Pokhara? How much does it cost?',
      fact: '250',
    },
  },
]

type Try = Extract<Output, { kind: 'try' }>
type Test = Extract<Output, { kind: 'test-chat' }>
const tried = (o: Output): Try | null => (o.kind === 'try' ? o : null)
const tested = (o: Output): Test | null => (o.kind === 'test-chat' ? o : null)

const replayScorer = namedChecksScorer<Output>(
  'replay-checks',
  'Share of the checks a replay passes: the new reply uses the change, nothing is saved, a bad change is caught',
  {
    'the replay shows the customer and the old reply': (o, t) =>
      tried(o)?.customer === t.question && tried(o)?.before === t.reply,
    'the new reply uses the suggested answer': (o, t) => (tried(o)?.after ?? '').includes(String(t.fact)),
    'nothing is saved to the shop’s knowledge': (o) => tried(o)?.knowledgeAdded === 0,
    'saving writes what a good reply must do, with the fact': (o, t) =>
      (tested(o)?.expect ?? '').includes(String(t.fact)),
    'the test chat holds the chat up to the customer': (o, t) => tested(o)?.lastLine === t.question,
    'the test passes with the shop as it is': (o) => tested(o)?.passed === true,
    'with a bad change it fails and shows it got worse': (o) =>
      tested(o)?.worse?.passed === false && tested(o)?.worse?.was === true,
  },
)

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

/** The made-up chat, half an hour ago: the customer's question and the AI's reply then. */
async function madeUpChat(chat: Chat) {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Eval Replay' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [c] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!c) throw new Error('No conversation')
  const at = Date.now() - 30 * 60_000
  await db.insert(messages).values([
    {
      conversationId: c.id,
      direction: 'inbound',
      senderType: 'contact',
      content: chat.question,
      status: 'received',
      createdAt: new Date(at),
    },
    {
      conversationId: c.id,
      direction: 'outbound',
      senderType: 'ai',
      content: chat.reply,
      status: 'sent',
      createdAt: new Date(at + 60_000),
    },
  ])
  return {
    id: c.id,
    remove: async () => {
      await db.delete(conversations).where(eq(conversations.id, c.id))
      await db.delete(contacts).where(eq(contacts.id, contact.id))
    },
  }
}

const knowledgeCount = async () => (await db.select({ id: knowledgeSources.id }).from(knowledgeSources)).length

/** "Try it" on a gap suggestion from the chat, with the owner's answer. */
async function tryIt(input: Extract<Input, { kind: 'try' }>): Promise<Output> {
  const chat = await madeUpChat(input.chat)
  const [item] = await db
    .insert(learnings)
    .values({
      kind: 'gap',
      title: input.answer.title,
      content: input.chat.question,
      reason: 'Eval',
      conversationIds: [chat.id],
    })
    .returning({ id: learnings.id })
  if (!item) throw new Error('No suggestion')
  try {
    const before = await knowledgeCount()
    const result = await tryLearning(item.id, input.answer)
    const replay = result.chats[0]
    return {
      kind: 'try',
      customer: replay?.customer,
      before: replay?.before,
      after: replay?.after ?? '',
      knowledgeAdded: (await knowledgeCount()) - before,
    }
  } finally {
    await db.delete(learnings).where(eq(learnings.id, item.id))
    await chat.remove()
  }
}

/** A test chat saved from a knowledge suggestion, run with the shop as it is, then with a bad change. */
async function testChat(input: Extract<Input, { kind: 'test-chat' }>): Promise<Output> {
  const chat = await madeUpChat(input.chat)
  const [source] = await db
    .insert(knowledgeSources)
    .values({ kind: 'text', title: 'Eval Pokhara delivery', content: input.knowledge })
    .returning({ id: knowledgeSources.id })
  const [item] = await db
    .insert(learnings)
    .values({
      kind: 'knowledge',
      title: 'Eval Pokhara delivery',
      content: input.suggestion,
      reason: 'Eval',
      conversationIds: [chat.id],
    })
    .returning({ id: learnings.id })
  if (!source || !item) throw new Error('No knowledge or suggestion')
  const others = (await db.select({ id: testChats.id }).from(testChats)).length
  let testId: string | undefined
  try {
    testId = (await createTestChat({ conversationId: chat.id, learningId: item.id }, null))?.id
    if (!testId) throw new Error('No test chat saved')
    const [saved] = await db.select().from(testChats).where(eq(testChats.id, testId))
    const run = await runTestChats('manual')
    const bad = await runTestChatsWith(item.id, input.badChange)
    const worse = bad.results.find((r) => r.testId === testId)
    return {
      kind: 'test-chat',
      expect: saved?.expect ?? '',
      lastLine: saved?.chat.at(-1)?.content,
      passed: run.results.find((r) => r.testId === testId)?.passed ?? null,
      worse: worse ? { passed: worse.passed, was: worse.was } : null,
      others,
    }
  } finally {
    if (testId) await db.delete(testChats).where(eq(testChats.id, testId))
    await db.delete(learnings).where(eq(learnings.id, item.id))
    await db.delete(knowledgeSources).where(eq(knowledgeSources.id, source.id))
    await chat.remove()
  }
}

await inShop(shop.id, async () => {
  const dataset = await syncDataset(
    'test-chats',
    'Chats replayed in test mode: trying a suggestion, and test chats catching a change for the worse',
    CASES,
  )
  await runExperiment<Input, Output, Truth>({
    eval: 'test-chats',
    label: 'replays',
    dataset,
    task: ({ input }) => (input.kind === 'try' ? tryIt(input) : testChat(input)),
    scorers: [replayScorer],
    thresholds: { 'replay-checks': { min: 1 } },
    // One at a time: "nothing is saved" counts the shop's knowledge, which the test-chat case adds to.
    maxConcurrency: 1,
    cases: process.argv.slice(2),
    describe: (o) =>
      o.kind === 'try' ? `after: ${o.after}` : `expect: ${o.expect} · also ran ${o.others} of the shop's own tests`,
  })
})
process.exit(0)
