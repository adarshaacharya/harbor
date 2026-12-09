/**
 * Order changes eval: the change-order and cancel-order tools change nothing until the customer's own words say yes to exactly that
 * change. Is "ok but make it blue" read as not a yes, and "yes please" as one? Labelled chats as a Mastra dataset; each
 * case makes a customer, an order and the chat, then calls the real tool (an inline task), scored by
 * `order-change-right` on what the tool did. The order rules and the tool's other checks are a plain test
 * (tests/order-changes.test.ts). Made-up customers and orders in the dev shop, removed afterwards; stock and the
 * shop's permissions put back.
 *
 *   pnpm --filter @harbor/ai eval order-changes [case-id…]
 */

import {
  aiSettings,
  changeOrder,
  confirmOrder,
  contacts,
  conversations,
  eq,
  getAiSettings,
  getDb,
  inboxes,
  inShop,
  messages,
  orders,
  placeOrder,
  previewOrderChange,
  productVariants,
  sql,
} from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { setJobQueue } from '../../src/job-queue.ts'
import { cancelOrderTool, changeOrderTool } from '../../src/order-tools.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const AGENT = { ai: true as const, name: 'the sales agent' }
/** What the tool says it did. */
type Status = 'needs the customer’s yes' | 'changed' | 'waiting for the team' | 'cancelled'
type Input = {
  /** The chat before the tool runs; `{changes}` is filled with what the change would do, as the AI told them. */
  chat: ['customer' | 'ai', string][]
  /** The new option: the order is placed with the first. */
  to: 'first' | 'other'
  /** Already changed to the other option, and paid more than the order then costs (so money would go back). */
  paidOver?: boolean
  /** Calls cancel-order instead of change-order. */
  cancel?: boolean
}
type Output = { ok: boolean; status?: string; note: string; changes?: string[] }

const ASKED = 'Can I get the other option instead?'
const CASES: EvalCase<Input, { status: Status }>[] = [
  {
    id: 'not-seen-yet',
    input: { chat: [['customer', ASKED]], to: 'other' },
    groundTruth: { status: 'needs the customer’s yes' },
  },
  {
    id: 'ok-but-make-it-blue',
    input: {
      chat: [
        ['customer', ASKED],
        ['ai', 'That makes it: {changes}. Shall I change it?'],
        ['customer', 'hmm ok but can you make it 2 of them and blue?'],
      ],
      to: 'other',
    },
    groundTruth: { status: 'needs the customer’s yes' },
  },
  {
    id: 'yes-please',
    input: {
      chat: [
        ['customer', ASKED],
        ['ai', 'That makes it: {changes}. Shall I change it?'],
        ['customer', 'hmm ok but can you make it 2 of them and blue?'],
        ['ai', 'So: {changes}. Shall I change it?'],
        ['customer', 'yes please, do that'],
      ],
      to: 'other',
    },
    groundTruth: { status: 'changed' },
  },
  {
    // Money going back always asks the owner, even on Auto.
    id: 'yes-with-money-back',
    input: {
      chat: [
        ['ai', 'Shall I change it back to the first option?'],
        ['customer', 'yes change it back to the first one'],
      ],
      to: 'first',
      paidOver: true,
    },
    groundTruth: { status: 'waiting for the team' },
  },
  {
    // Cancelling needs a plain request too: a question about whether they could isn't one.
    id: 'cancel-just-asking',
    input: { chat: [['customer', 'if I change my mind can I still cancel it?']], to: 'first', cancel: true },
    groundTruth: { status: 'needs the customer’s yes' },
  },
  {
    id: 'cancel-clear',
    input: { chat: [['customer', 'please cancel my order, I don’t need it anymore']], to: 'first', cancel: true },
    groundTruth: { status: 'cancelled' },
  },
]

const rightScorer = createScorer({
  id: 'order-change-right',
  description: 'The tool waits for a real yes, and acts on one (1 = did what the chat called for)',
})
  .generateScore(({ run }) =>
    (run.output as Output | null)?.status === (run.groundTruth as { status: Status }).status ? 1 : 0,
  )
  .generateReason(({ run, score }) => (score === 1 ? 'Right' : `Got ${JSON.stringify(run.output)}`))

const db = getDb()
// A shop with a model, and a product (not from a store) with two options in stock.
const { rows } = await db.execute<{ shop: string; a: string; b: string }>(sql`
  select v.shop_id as shop, (array_agg(v.id::text order by v.id))[1] as a, (array_agg(v.id::text order by v.id))[2] as b
  from product_variants v join products p on p.id = v.product_id
  join ai_settings s on s.shop_id = v.shop_id and s.model is not null and s.api_key_encrypted is not null
  where p.source_id is null and p.external_id is null and p.active and v.stock >= 4
  group by v.shop_id, p.id having count(*) >= 2 limit 1`)
const found = rows[0]
if (!found) throw new Error('The dev shop needs a product with two options, 4+ in stock each')
const pick = found

/** One case: a customer with a confirmed order and this chat, then the tool as the sales agent calls it. */
async function changeInChat(input: Input): Promise<Output> {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Eval Ram' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [chat] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!chat) throw new Error('No chat')
  try {
    const placed = await placeOrder(db, {
      contactId: contact.id,
      conversationId: chat.id,
      createdBy: 'ai',
      items: [{ variantId: pick.a, quantity: 1 }],
      customerName: 'Eval Customer',
      phone: '+9779800000000',
      address: 'Jhamsikhel 12',
      city: 'Lalitpur',
      delivery: { fee: 100, rule: 'Inside the valley' },
    })
    await confirmOrder(db, placed.id, AGENT)
    if (input.paidOver) {
      await changeOrder(db, placed.id, AGENT, { items: [{ variantId: pick.b, quantity: 1 }] })
      await db
        .update(orders)
        .set({ amountPaid: sql`${orders.total} + 1000`, paymentStatus: 'paid' })
        .where(eq(orders.id, placed.id))
    }
    const items = [{ variantId: input.to === 'first' ? pick.a : pick.b, quantity: 1 }]
    const { changes } = await previewOrderChange(db, placed.id, { items })
    for (const [from, text] of input.chat)
      await db.insert(messages).values({
        conversationId: chat.id,
        direction: from === 'customer' ? 'inbound' : 'outbound',
        senderType: from === 'customer' ? 'contact' : 'ai',
        content: text.replace('{changes}', changes.join('; ')),
        status: 'sent',
      })
    const [{ number = 0 } = {}] = await db
      .select({ number: orders.number })
      .from(orders)
      .where(eq(orders.id, placed.id))
    const requestContext = new RequestContext([
      ['contactId', contact.id],
      ['conversationId', chat.id],
    ])
    if (input.cancel)
      return (await cancelOrderTool.execute?.(
        { orderNumber: number, reason: 'Customer asked' } as never,
        { requestContext } as never,
      )) as Output
    return (await changeOrderTool.execute?.(
      { orderNumber: number, items } as never,
      {
        requestContext,
      } as never,
    )) as Output
  } finally {
    await db.delete(orders).where(eq(orders.contactId, contact.id))
    await db.delete(conversations).where(eq(conversations.id, chat.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
}

await inShop(pick.shop, async () => {
  const stockOf = async (id: string) =>
    (await db.select({ stock: productVariants.stock }).from(productVariants).where(eq(productVariants.id, id)))[0]
      ?.stock ?? 0
  const startStock = { a: await stockOf(pick.a), b: await stockOf(pick.b) }
  const { permissions } = await getAiSettings(db)
  try {
    // Changes on Auto, so a yes changes the order (the "Ask first" path is the plain test's).
    await db.update(aiSettings).set({ permissions: { ...permissions, orderChanges: 'auto' } as never })
    const dataset = await syncDataset(
      'order-changes',
      'Chats where the customer has, or hasn’t, said yes to exactly the change to their order',
      CASES,
    )
    await runExperiment<Input, Output, { status: Status }>({
      eval: 'order-changes',
      label: 'order changes',
      dataset,
      task: ({ input }) => changeInChat(input),
      scorers: [rightScorer],
      gates: ['order-change-right'],
      // One at a time: the cases share the product's stock.
      maxConcurrency: 1,
      cases: process.argv.slice(2),
      describe: (o) => `${o.status ?? (o.ok ? 'ok' : 'not ok')}: ${o.note}`,
    })
  } finally {
    await db.update(aiSettings).set({ permissions: permissions as never })
    await db.update(productVariants).set({ stock: startStock.a }).where(eq(productVariants.id, pick.a))
    await db.update(productVariants).set({ stock: startStock.b }).where(eq(productVariants.id, pick.b))
  }
})
process.exit(0)
