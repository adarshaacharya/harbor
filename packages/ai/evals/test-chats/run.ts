/**
 * Test chats eval, in the dev shop with made-up data removed afterwards:
 *   - saved lookups are served back: same arguments first, then the next one for that tool, each once;
 *   - saving a chat from a suggestion writes what a good reply must do, with the suggestion's fact;
 *   - the test passes with the shop's knowledge as it is;
 *   - with a bad change in place (Pokhara not delivered), the same test fails and shows it got worse.
 *
 *   pnpm --filter @omni/ai eval:test-chats
 */
import { RequestContext } from '@mastra/core/request-context'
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
} from '@omni/db'
import { createTestChat, runTestChats, runTestChatsWith } from '../../src/index.ts'
import { mockedTool } from '../../src/replay.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
}

console.log('# Test chats eval\n')
// Saved lookups, without the AI.
const rc = new RequestContext<Record<string, unknown>>()
rc.set('toolMocks', [
  { toolName: 'checkOrdersTool', args: {}, output: { orders: ['first'] } },
  { toolName: 'searchProductsTool', args: { query: 'kurta' }, output: { results: ['kurta'] } },
  { toolName: 'searchProductsTool', args: { query: 'shawl' }, output: { results: ['shawl'] } },
])
const call = (toolName: string, input: unknown) =>
  (mockedTool({ toolName, input, context: { requestContext: rc } } as never) as { output?: unknown } | undefined)
    ?.output
const shawl = call('searchProductsTool', { query: 'shawl' })
const other = call('searchProductsTool', { query: 'scarf' })
const none = call('searchProductsTool', { query: 'more' })
check(
  'saved lookups: same arguments first, then the next for that tool, each once',
  JSON.stringify(shawl) === '{"results":["shawl"]}' &&
    JSON.stringify(other) === '{"results":["kurta"]}' &&
    none === undefined,
  JSON.stringify({ shawl, other, none }),
)
check('a tool with no saved lookup runs as usual', call('placeOrderTool', {}) === undefined)

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Eval Tests' }).returning({ id: contacts.id })
  const [c] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact!.id })
    .returning({ id: conversations.id })
  const question = 'Do you deliver to Pokhara? How much does it cost?'
  const at = Date.now() - 30 * 60_000
  await db.insert(messages).values([
    {
      conversationId: c!.id,
      direction: 'inbound',
      senderType: 'contact',
      content: question,
      status: 'received',
      createdAt: new Date(at),
    },
    {
      conversationId: c!.id,
      direction: 'outbound',
      senderType: 'ai',
      content: 'Yes! Delivery to Pokhara is NPR 250 and takes 2–3 days.',
      status: 'sent',
      createdAt: new Date(at + 60_000),
    },
  ])
  const [source] = await db
    .insert(knowledgeSources)
    .values({
      kind: 'text',
      title: 'Eval Pokhara delivery',
      content: 'We deliver to Pokhara in 2–3 days. Delivery there costs NPR 250.',
    })
    .returning({ id: knowledgeSources.id })
  const [item] = await db
    .insert(learnings)
    .values({
      kind: 'knowledge',
      title: 'Eval Pokhara delivery',
      content: 'Delivery to Pokhara costs NPR 250 and takes 2–3 days.',
      reason: 'Eval',
      conversationIds: [c!.id],
    })
    .returning({ id: learnings.id })
  const others = (await db.select({ id: testChats.id }).from(testChats)).length
  let testId: string | undefined
  try {
    const made = await createTestChat({ conversationId: c!.id, learningId: item!.id }, null)
    testId = made?.id
    const [saved] = await db.select().from(testChats).where(eq(testChats.id, testId!))
    console.log(`Expect: ${saved?.expect}\n`)
    check(
      'saving writes what a good reply must do, with the fact',
      /250/.test(saved?.expect ?? ''),
      saved?.expect ?? '',
    )
    check(
      'the test chat holds the chat up to the customer',
      saved?.chat.at(-1)?.content === question,
      JSON.stringify(saved?.chat),
    )

    const run = await runTestChats('manual')
    const mine = run.results.find((r) => r.testId === testId)
    check('the test passes with the shop as it is', mine?.passed === true, mine?.reply ?? 'not run')

    const bad = await runTestChatsWith(item!.id, {
      title: 'Eval Pokhara delivery',
      content: 'We do not deliver to Pokhara.',
      saveAs: 'knowledge',
    })
    const worse = bad.results.find((r) => r.testId === testId)
    check(
      'with a bad change it fails and shows it got worse',
      worse?.passed === false && worse?.was === true,
      JSON.stringify(worse),
    )
    if (others) console.log(`(also ran ${others} of the shop's own tests)`)
  } finally {
    if (testId) await db.delete(testChats).where(eq(testChats.id, testId))
    await db.delete(learnings).where(eq(learnings.id, item!.id))
    await db.delete(knowledgeSources).where(eq(knowledgeSources.id, source!.id))
    await db.delete(conversations).where(eq(conversations.id, c!.id))
    await db.delete(contacts).where(eq(contacts.id, contact!.id))
  }
})
recordEval('test-chats', 'test chats', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
