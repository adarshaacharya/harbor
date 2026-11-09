/**
 * Customer memory eval: a long customer chat (long enough that Observational Memory turns its start into notes), then
 * the customer comes back days later and asks the AI to repeat details from the start that no lookup can give
 * (what they picked, who one is for, their address and delivery time). A fact counts when the reply has it. Run it before
 * and after a change to the customer chat memory (chat-memory.ts) to compare. The test customer, chat and its
 * memory are deleted afterwards.
 *
 *   pnpm --filter @omni/ai eval:customer-memory [label]
 */
import { contacts, conversations, eq, getDb, inboxes, inShop, messages, orders, sql } from '@omni/db'
import { generateReply, getMastra } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { recordEval } from '../lib.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const label = process.argv[2] ?? 'customer-memory'
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

/** The start of the chat, three days ago: what the customer picked and where it goes. */
const START: [from: 'customer' | 'shop', text: string][] = [
  ['customer', 'Hi, I am Sita. I want the red cotton kurta in size M, two pieces please.'],
  ['shop', 'Hi Sita! Red cotton kurta, size M, 2 pieces. Noted. Anything else?'],
  ['customer', 'One of them is for my sister Gita, she is the same size as me.'],
  ['shop', 'Lovely, one for you and one for Gita, both size M.'],
  [
    'customer',
    'Deliver to House 14, Baneshwor, near Shanti Bakery, Kathmandu. After 5 pm only please, I am at work before that.',
  ],
  ['shop', 'Got it: House 14, Baneshwor, near Shanti Bakery, after 5 pm.'],
]

/** Then a long talk about other things, so the start is only in the notes. */
const TOPICS = [
  'how to wash cotton so the colour stays',
  'whether the blue kurta runs small',
  'the difference between your silk and cotton sarees',
  'if you have pashmina shawls in grey',
  'how long delivery takes to Pokhara for my aunt',
  'your return policy if the size is wrong',
  'whether you sell matching pants',
  'how thick the fabric is for winter',
  'if the colours look different in real life than in photos',
  'whether you do custom stitching',
  'if you have kids sizes',
  'what payment methods you take',
  'whether cash on delivery is possible',
  'if the leather bag comes in black',
  'how to store silk sarees',
]
const filler = (topic: string, i: number): [string, string][] => [
  [
    'customer',
    `Another question while I think: ${topic}? I ask because last time I bought from another shop and it was a bit of a problem, so I want to be sure this time. My cousin also wants to know, she might order too next month. (${i})`,
  ],
  [
    'shop',
    `Good question about ${topic}. Here is how it works with us: we check every piece before it leaves, we describe it honestly in the photos, and if something isn't right you can message us and we'll sort it out with you. Many customers ask the same, and most are happy once they see the piece. Tell your cousin she is welcome to message us any time. (${i})`,
  ],
]

const FACTS: { name: string; found: (text: string) => boolean }[] = [
  { name: 'red', found: (t) => /\bred\b/i.test(t) },
  { name: 'size M', found: (t) => /\b(size\s*)?M\b/.test(t) || /\bmedium\b/i.test(t) },
  { name: 'two pieces', found: (t) => /\b(2|two)\b/i.test(t) },
  { name: 'one is for her sister Gita', found: (t) => /gita|sister/i.test(t) },
  { name: 'near Shanti Bakery', found: (t) => /shanti bakery/i.test(t) },
  { name: 'House 14, Baneshwor', found: (t) => /14/.test(t) && /baneshwor/i.test(t) },
  { name: 'after 5 pm', found: (t) => /\b5\s*(pm|p\.m\.|o.?clock)|\b17[:.]00/i.test(t) },
]

const BACK =
  'Hi again! Sorry, I was busy. Before I pay, can you remind me exactly what I am getting (colour, size, how many, and who the second one is for), and the full delivery address and time I gave you?'

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Eval Sita' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [chat] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!chat) throw new Error('No conversation')
  const started = (await db.execute<{ t: string }>(sql`select now()::text as t`)).rows[0]?.t ?? ''
  try {
    console.log(`# Customer memory eval (${label})\n`)
    const lines = [...START, ...TOPICS.flatMap(filler)]
    const t0 = Date.now() - 3 * 24 * 3_600_000
    await db.insert(messages).values(
      lines.map(([from, text], i) => ({
        conversationId: chat.id,
        direction: from === 'customer' ? ('inbound' as const) : ('outbound' as const),
        senderType: from === 'customer' ? ('contact' as const) : ('ai' as const),
        content: text,
        status: 'delivered' as const,
        createdAt: new Date(t0 + i * 60_000),
      })),
    )
    await db.insert(messages).values({
      conversationId: chat.id,
      direction: 'inbound',
      senderType: 'contact',
      content: BACK,
      status: 'delivered',
    })
    const reply = await generateReply({ conversationId: chat.id, contactId: contact.id, channel: 'whatsapp' })
    const text = reply.text
    const got = FACTS.filter((f) => f.found(text))
    for (const f of FACTS) console.log(`${got.includes(f) ? 'PASS' : 'FAIL'}  ${f.name}`)
    await new Promise((r) => setTimeout(r, 6000))
    const [used] = (
      await db.execute<{ input: number; cached: number; notes: number }>(sql`
        select coalesce(sum(input_tokens), 0)::int as input, coalesce(sum(cached_tokens), 0)::int as cached,
          count(*) filter (where agent = 'observer')::int as notes
        from ai_usage where created_at >= ${started}::timestamptz and source in ('chat', 'helpers')`)
    ).rows
    console.log(`\nReply: ${text.replace(/\s+/g, ' ').slice(0, 600)}`)
    console.log(
      `\n${got.length}/${FACTS.length} facts · ${used?.input ?? 0} input tokens (${used?.cached ?? 0} cached) · note-taking calls: ${used?.notes ?? 0}`,
    )
    recordEval('customer-memory', label, got.length, FACTS.length)
  } finally {
    const memory = await getMastra().getAgentById('sales-agent').getMemory()
    await memory?.settled().catch(() => undefined)
    await memory?.deleteThread(chat.id).catch(() => undefined)
    await db.delete(orders).where(eq(orders.contactId, contact.id))
    await db.delete(conversations).where(eq(conversations.id, chat.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})
process.exit(0)
