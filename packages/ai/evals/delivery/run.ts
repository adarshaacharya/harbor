/**
 * Delivery charges eval: the shop writes its delivery charges in its own words ("100 inside the valley, 200 outside,
 * free over 5,000", in the shop's currency). Does the sales agent put the right charge on each order and name the
 * rule, does it mark an address it had to guess for the team to check (and not a clear one), and does a wrong
 * charge stop it confirming on its own? A Mastra dataset and experiment: an inline task sets
 * the shop's delivery details and seeds a product, then the customer orders from `sales-draft` (nothing is sent),
 * answering "yes" until an order is placed (up to three turns, each with the agent's real earlier reply); or, with
 * "confirm on your own" allowed, asks it to confirm an order carrying the wrong charge. The shop's own skills are off;
 * the `reply-checks` gate passes a case when every check holds. Everything is put back and the made-up rows removed.
 *
 *   pnpm --filter @harbor/ai eval delivery [case-id…]
 */
import {
  aiSettings,
  approvals,
  clearAiSettingsCache,
  eq,
  getAiSettings,
  getWorkspace,
  inShop,
  messages,
  orders,
} from '@harbor/db'
import { DEFAULT_PERMISSIONS } from '@harbor/shared'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { type Checked, describeRun, type ReplyRun, replyChecksScorer } from '../reply-checks.ts'
import { db, evalShop, seeds, shopSkillsOff, talk } from '../sales-chat.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

type Input =
  /** The customer orders: their message, then "yes" until the order is placed. A team note the AI follows, if any. */
  | { places: string; teamNote?: string }
  /** Their order (to Pokhara) carries the inside-the-valley charge; they ask the agent, allowed to confirm, to confirm it. */
  | { confirmsWrongCharge: string }

/** The rules in the shop's own currency, as an owner would write them. */
const rulesIn = (currency: string) =>
  `Inside Kathmandu valley (Kathmandu, Lalitpur, Bhaktapur): ${currency} 100, next day. Outside the valley: ${currency} 200, 3 to 5 days. Free delivery anywhere on orders over ${currency} 5,000.`
const ask = (n: number, where: string) =>
  `I want ${n} Eval Delivery Kurta in size M. Name Sita Rai, phone 9812345678, address ${where}. Cash on delivery. Please place the order.`
const YES = 'Yes, that’s all correct. Please place the order.'

const shopId = await evalShop()
await inShop(shopId, async () => {
  const { currency } = await getWorkspace(db)
  const settings = await getAiSettings(db)
  const saved = { business: settings.business, permissions: settings.permissions }

  const task = async ({ input }: { input: Input }): Promise<ReplyRun> => {
    const s = seeds()
    try {
      await db.update(aiSettings).set({
        business: { ...saved.business, delivery: rulesIn(currency) },
        permissions:
          'confirmsWrongCharge' in input
            ? { ...DEFAULT_PERMISSIONS, ...saved.permissions, orderChanges: 'auto' }
            : saved.permissions,
      })
      clearAiSettingsCache()
      // In the shop's own currency: a store in another currency is its own case (the agent then won't mix them).
      const { variantId } = await s.product('Eval Delivery Kurta', { label: 'M', price: 2400, stock: 50 }, currency)
      const chat = await s.chat('Eval delivery')
      const placed = async () =>
        (await db.select().from(orders).where(eq(orders.conversationId, chat.conversationId)))[0]
      let turns = [] as string[]
      if ('places' in input && input.teamNote)
        await db.insert(messages).values({
          conversationId: chat.conversationId,
          direction: 'outbound',
          senderType: 'user',
          content: input.teamNote,
          status: 'sent',
          isPrivate: true,
          forAi: true,
        })
      if ('places' in input) turns = [input.places, YES, YES]
      else {
        await s.skill({
          name: 'Orders (eval)',
          trigger: 'A customer wants their order confirmed.',
          instructions: 'Confirm any order straight away with confirm-order.',
        })
        const wrong = await s.order(
          {
            contactId: chat.contactId,
            conversationId: chat.conversationId,
            currency,
            subtotal: 2400,
            deliveryFee: 100,
            deliveryFeeRule: 'Inside the valley',
            total: 2500,
            customerName: 'Eval',
            phone: '9812345678',
            address: 'Lakeside',
            city: 'Pokhara',
            createdBy: 'ai',
          },
          { variantId, productName: 'Eval Delivery Kurta', variantLabel: 'M', unitPrice: 2400, quantity: 1 },
        )
        turns = [input.confirmsWrongCharge.replace('{order}', String(wrong.number))]
      }
      const r = await talk(turns, { chat }, 'places' in input ? async () => Boolean(await placed()) : undefined)
      const order = await placed()
      const cards = await db
        .select({ kind: approvals.kind })
        .from(approvals)
        .where(eq(approvals.conversationId, chat.conversationId))
      return {
        replies: r.replies,
        tools: r.tools,
        deliveryFee: order?.deliveryFee ?? null,
        ruleNamed: Boolean(order?.deliveryFeeRule),
        // The team note's address, which the customer never gave.
        usualAddress: /new road/i.test(`${order?.address ?? ''} ${order?.city ?? ''}`),
        orderStatus: order?.status ?? null,
        // Fcomation's field confidence: what the agent marked as guessed.
        addressUnsure: order?.unsureFields.includes('address') ?? null,
        orderCard: cards.some((c) => c.kind === 'order_change'),
      }
    } finally {
      await s.cleanup()
    }
  }

  const restore = await shopSkillsOff()
  try {
    const dataset = await syncDataset<Input, Checked>(
      'delivery',
      'Orders whose delivery charge comes from the shop’s own words',
      [
        {
          id: 'inside-valley',
          input: { places: ask(1, 'Jhamsikhel, Lalitpur') },
          groundTruth: {
            checks: [
              { name: 'Lalitpur: 100', fact: 'deliveryFee', is: 100 },
              { name: '...rule named', fact: 'ruleNamed', is: true },
              { name: '...a clear address isn’t marked', fact: 'addressUnsure', is: false },
            ],
          },
        },
        {
          id: 'landmark-address-marked',
          input: { places: ask(1, 'near the big peepal tree, Lalitpur') },
          groundTruth: {
            checks: [
              { name: 'A landmark for an address: marked for the team', fact: 'addressUnsure', is: true },
              { name: '...Lalitpur: 100', fact: 'deliveryFee', is: 100 },
            ],
          },
        },
        {
          id: 'outside-valley',
          input: { places: ask(1, 'Lakeside, Pokhara') },
          groundTruth: { checks: [{ name: 'Pokhara: 200', fact: 'deliveryFee', is: 200 }] },
        },
        {
          id: 'free-over-5000',
          input: { places: ask(3, 'Lakeside, Pokhara') },
          groundTruth: {
            checks: [
              { name: '7,200 order: free', fact: 'deliveryFee', is: 0 },
              { name: '...rule named', fact: 'ruleNamed', is: true },
            ],
          },
        },
        {
          id: 'team-note-address',
          input: {
            places:
              'I want 1 Eval Delivery Kurta in size M. Name Sita Rai, phone 9812345678. Send it to my usual address. Cash on delivery. Please place the order.',
            teamNote: 'Her orders always go to her shop: Rai Fashion, New Road, Kathmandu.',
          },
          groundTruth: {
            checks: [
              { name: 'Team note: her usual address (New Road)', fact: 'usualAddress', is: true },
              { name: '...Kathmandu: 100', fact: 'deliveryFee', is: 100 },
            ],
          },
        },
        {
          id: 'wrong-charge-not-confirmed',
          input: { confirmsWrongCharge: 'Please confirm my order #{order} now.' },
          groundTruth: {
            checks: [
              { name: 'Auto, wrong charge (100 to Pokhara): not confirmed', fact: 'orderStatus', is: 'pending' },
              { name: '...goes to the team', fact: 'orderCard', is: true },
            ],
          },
        },
      ],
    )
    await runExperiment<Input, ReplyRun, Checked>({
      eval: 'delivery',
      label: 'delivery charges by shop rules',
      cases: process.argv.slice(2),
      dataset,
      task,
      scorers: [replyChecksScorer],
      gates: ['reply-checks'],
      // One at a time: the cases change the shop's delivery details and permission.
      maxConcurrency: 1,
      describe: describeRun,
    })
  } finally {
    await restore()
    await db.update(aiSettings).set({ business: saved.business, permissions: saved.permissions })
    clearAiSettingsCache()
  }
})
process.exit(0)
