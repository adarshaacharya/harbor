/**
 * Reply cache eval: three new customers, each with their own saved details, ask the same simple question one after
 * the other. It reports how much of each first reply's input the provider served from its prompt cache: what is the
 * same for every customer (the shop's instructions, the tools) can be cached across them, what differs can't. Run it
 * before and after a change to what goes in the sales agent's prompt. The test customers are deleted afterwards.
 *
 *   pnpm --filter @harbor/ai eval reply-cache [label]
 */
import { contacts, conversations, eq, getDb, inboxes, inShop, messages, orders, sql } from '@harbor/db'
import { generateReply, getMastra } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { cacheShareScorer } from '../../src/scorers.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const label = process.argv[2] ?? 'reply-cache'
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const CUSTOMERS = [
  { id: 'asha', name: 'Eval Asha', attributes: { size: 'M', city: 'Lalitpur', likes: 'cotton, bright colours' } },
  { id: 'bikash', name: 'Eval Bikash', attributes: { size: 'XL', city: 'Pokhara', likes: 'dark colours, hoodies' } },
  {
    id: 'chandra',
    name: 'Eval Chandra',
    attributes: { size: 'L', city: 'Biratnagar', likes: 'silk, gifts for family' },
  },
]
const QUESTION = 'Hi! Do you have cotton kurtas in my size?'

type Customer = (typeof CUSTOMERS)[number]
type Reply = { text: string; inputTokens: number; cachedTokens: number }

/** A new customer with these saved details asks the question: their first reply and what it cost. */
async function firstReply(customer: Customer, inboxId: string): Promise<Reply> {
  const [contact] = await db
    .insert(contacts)
    .values({ name: customer.name, attributes: customer.attributes })
    .returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [chat] = await db
    .insert(conversations)
    .values({ inboxId, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!chat) throw new Error('No conversation')
  try {
    await db.insert(messages).values({
      conversationId: chat.id,
      direction: 'inbound',
      senderType: 'contact',
      content: QUESTION,
      status: 'delivered',
    })
    const from = (await db.execute<{ t: string }>(sql`select now()::text as t`)).rows[0]?.t ?? ''
    const reply = await generateReply({ conversationId: chat.id, contactId: contact.id, channel: 'whatsapp' })
    await new Promise((r) => setTimeout(r, 6000))
    const [used] = (
      await db.execute<{ input: number; cached: number }>(sql`
        select coalesce(sum(input_tokens), 0)::int as input, coalesce(sum(cached_tokens), 0)::int as cached
        from ai_usage where source = 'chat' and agent = 'sales-agent' and created_at >= ${from}::timestamptz`)
    ).rows
    return {
      text: reply.blocked ? '(stopped)' : reply.text,
      inputTokens: used?.input ?? 0,
      cachedTokens: used?.cached ?? 0,
    }
  } finally {
    const memory = await getMastra().getAgentById('sales-agent').getMemory()
    await memory?.settled().catch(() => undefined)
    await memory?.deleteThread(chat.id).catch(() => undefined)
    await db.delete(orders).where(eq(orders.contactId, contact.id))
    await db.delete(conversations).where(eq(conversations.id, chat.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
}

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  console.log(`# Reply cache eval (${label})\n`)
  const dataset = await syncDataset(
    'reply-cache',
    'New customers, each with their own details, ask the same question: how much of the first reply is cached',
    CUSTOMERS.map((c) => ({ id: c.id, input: c })),
  )
  // One at a time, in order: the first customer warms the cache, the others show what is shared across customers.
  const run = await runExperiment<Customer, Reply, unknown>({
    eval: 'reply-cache',
    label,
    dataset,
    task: ({ input }) => firstReply(input, inbox.id),
    scorers: [cacheShareScorer],
    maxConcurrency: 1,
  })
  for (const r of run.results) {
    const o = r.output
    if (o)
      console.log(
        `${r.case.padEnd(8)} ${o.inputTokens} input tokens, ${o.cachedTokens} cached (${Math.round((r.scores['cache-share'] ?? 0) * 100)}%) · ${o.text.replace(/\s+/g, ' ').slice(0, 90)}`,
      )
  }
})
process.exit(0)
