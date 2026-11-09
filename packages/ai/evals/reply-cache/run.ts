/**
 * Reply cache eval: three new customers, each with their own saved details, ask the same simple question one after
 * the other. It reports how much of each first reply's input the provider served from its prompt cache: what is the
 * same for every customer (the shop's instructions, the tools) can be cached across them, what differs can't. Run it
 * before and after a change to what goes in the sales agent's prompt. The test customers are deleted afterwards.
 *
 *   pnpm --filter @omni/ai eval:reply-cache [label]
 */
import { contacts, conversations, getDb, inArray, inboxes, inShop, messages, orders, sql } from '@omni/db'
import { generateReply, getMastra } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { recordEval } from '../lib.ts'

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
  { name: 'Eval Asha', attributes: { size: 'M', city: 'Lalitpur', likes: 'cotton, bright colours' } },
  { name: 'Eval Bikash', attributes: { size: 'XL', city: 'Pokhara', likes: 'dark colours, hoodies' } },
  { name: 'Eval Chandra', attributes: { size: 'L', city: 'Biratnagar', likes: 'silk, gifts for family' } },
]
const QUESTION = 'Hi! Do you have cotton kurtas in my size?'

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  const made: { contactId: string; conversationId: string }[] = []
  try {
    console.log(`# Reply cache eval (${label})\n`)
    const shares: number[] = []
    for (const c of CUSTOMERS) {
      const [contact] = await db.insert(contacts).values(c).returning({ id: contacts.id })
      if (!contact) throw new Error('No contact')
      const [chat] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: contact.id })
        .returning({ id: conversations.id })
      if (!chat) throw new Error('No conversation')
      made.push({ contactId: contact.id, conversationId: chat.id })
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
      const share = used?.input ? Math.round((100 * used.cached) / used.input) : 0
      shares.push(share)
      console.log(
        `${c.name.padEnd(13)} ${used?.input ?? 0} input tokens, ${used?.cached ?? 0} cached (${share}%) · ${reply.blocked ? 'stopped' : reply.text.replace(/\s+/g, ' ').slice(0, 90)}`,
      )
    }
    // The first customer warms the cache; the others show what is shared across customers.
    const later = shares.slice(1)
    const avg = Math.round(later.reduce((a, b) => a + b, 0) / Math.max(later.length, 1))
    recordEval('reply-cache', label, avg, 100)
    console.log(`\nCached on the 2nd and 3rd customers' first replies: ${avg}%`)
  } finally {
    const memory = await getMastra().getAgentById('sales-agent').getMemory()
    await memory?.settled().catch(() => undefined)
    for (const m of made) await memory?.deleteThread(m.conversationId).catch(() => undefined)
    const contactIds = made.map((m) => m.contactId)
    if (contactIds.length) {
      await db.delete(orders).where(inArray(orders.contactId, contactIds))
      await db.delete(conversations).where(
        inArray(
          conversations.id,
          made.map((m) => m.conversationId),
        ),
      )
      await db.delete(contacts).where(inArray(contacts.id, contactIds))
    }
  }
})
process.exit(0)
