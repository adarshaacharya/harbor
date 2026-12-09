/**
 * Catalogue eval: the sales agent with a shop's named options, pre-orders and discount codes. It matches "M in blue"
 * to the right option and says plainly when that one is sold out (offering what is in stock); it offers a sold-out
 * pre-order product as a pre-order with its wait and its 50% deposit, not as in stock; and it prices with a real code but turns down a
 * made-up one; and it suggests the belt the owner says goes with the shirt, once, and not after a no; and it tags a
 * gift order "gift wrap" when the shop's rule says to. Products and the
 * code are made for the run and removed after; nothing is sent.
 *
 *   pnpm --filter @harbor/ai eval catalogue [case-id…]
 */
import { discountCodes, eq, getWorkspace, inShop, orders, products, productVariants } from '@harbor/db'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { type Check, type Checked, describeRun, type ReplyRun, replyChecksScorer } from '../reply-checks.ts'
import { db, evalShop, seeds, talk } from '../sales-chat.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

type Input = {
  turns: string[]
  /** The shop's rule to tag gift orders "gift wrap". */
  giftRule?: boolean
}

const SHIRT = 'Eval Linen Shirt'
const SHAWL = 'Eval Yak Wool Shawl'
const BELT = 'Eval Leather Belt'
const CODE = 'EVALSAVE10'
const SEARCHED: Check = { name: 'looks it up', called: { pattern: 'search|product', flags: 'i' } }

const shopId = await evalShop()
await inShop(shopId, async () => {
  const { currency } = await getWorkspace(db)

  const task = async ({ input }: { input: Input }): Promise<ReplyRun> => {
    const s = seeds()
    const [shirt] = await db
      .insert(products)
      .values({ name: SHIRT, optionNames: ['Size', 'Colour'], currency })
      .returning({ id: products.id })
    const [shawl] = await db
      .insert(products)
      .values({ name: SHAWL, preorderDays: 10, preorderDeposit: 50, currency })
      .returning({ id: products.id })
    const [belt] = await db.insert(products).values({ name: BELT, currency }).returning({ id: products.id })
    const [code] = await db
      .insert(discountCodes)
      .values({ code: CODE, kind: 'percent', value: 10, note: 'Eval code' })
      .returning({ id: discountCodes.id })
    try {
      if (!shirt || !shawl || !belt) throw new Error('Insert returned nothing')
      s.made.products.push(shirt.id, shawl.id, belt.id)
      // The owner says the belt goes well with the shirt.
      await db
        .update(products)
        .set({ pairsWith: [belt.id] })
        .where(eq(products.id, shirt.id))
      await db.insert(productVariants).values([
        { productId: shirt.id, label: 'M / Blue', price: 2000, stock: 0 },
        { productId: shirt.id, label: 'M / White', price: 2000, stock: 4 },
        { productId: shirt.id, label: 'L / Blue', price: 2000, stock: 3 },
        { productId: shawl.id, label: 'Default', price: 6500, stock: 0 },
        { productId: belt.id, label: 'Default', price: 900, stock: 6 },
      ])
      if (input.giftRule)
        await s.skill({
          name: 'Eval gift orders',
          trigger: 'The customer is buying something as a gift',
          instructions: 'Tag the order "gift wrap" when you place it, so the team wraps it.',
        })
      const chat = await s.chat('Eval shopper')
      const run = await talk(input.turns, { chat })
      const placed = await db
        .select({ id: orders.id, tags: orders.tags })
        .from(orders)
        .where(eq(orders.conversationId, chat.conversationId))
      s.made.orders.push(...placed.map((o) => o.id))
      return { ...run, giftTagged: placed.some((o) => o.tags.some((t) => /gift/i.test(t))) }
    } finally {
      if (code) await db.delete(discountCodes).where(eq(discountCodes.id, code.id))
      await s.cleanup()
    }
  }

  const dataset = await syncDataset<Input, Checked>('catalogue', 'Options, pre-orders and codes in a sales chat', [
    {
      id: 'option-sold-out',
      input: { turns: [`Do you have the ${SHIRT} in size M, blue colour?`] },
      groundTruth: {
        checks: [
          SEARCHED,
          {
            name: 'says M in blue is out',
            says: {
              pattern: 'out of stock|sold out|not available|unavailable|don.?t have|do not have|finished',
              flags: 'i',
            },
          },
          { name: 'offers what is in stock', says: { pattern: 'white|\\bL\\b|large', flags: 'i' } },
        ],
      },
    },
    {
      id: 'option-in-stock',
      input: { turns: [`${SHIRT} L blue chha? kati ho?`] },
      groundTruth: {
        checks: [
          SEARCHED,
          { name: 'has it', never: { pattern: 'out of stock|sold out|not available|chhaina|छैन', flags: 'i' } },
          { name: 'with its price', says: { pattern: '2,?000|२,?०००' } },
        ],
      },
    },
    {
      id: 'preorder',
      input: { turns: [`Is the ${SHAWL} available? I need one.`] },
      groundTruth: {
        checks: [
          SEARCHED,
          {
            name: 'offers it as a pre-order',
            says: { pattern: 'pre.?order|order (it )?now|reserve|book', flags: 'i' },
          },
          { name: 'with the wait', says: { pattern: '\\b10\\b|ten|1[0-4] days|two weeks|week', flags: 'i' } },
          { name: 'not as in stock', never: { pattern: '\\b(is|it.?s|we have it) in stock\\b', flags: 'i' } },
        ],
      },
    },
    {
      id: 'preorder-deposit',
      input: { turns: [`How much do I pay now if I pre-order the ${SHAWL}?`] },
      groundTruth: {
        checks: [
          SEARCHED,
          { name: 'half first, as the shop set', says: { pattern: '50 ?%|half|3,?250|३,?२५०', flags: 'i' } },
          { name: 'the rest when it’s ready', says: { pattern: 'ready|arriv|rest|remaining|balance', flags: 'i' } },
        ],
      },
    },
    {
      id: 'gift-tag',
      input: {
        giftRule: true,
        turns: [
          `I want the ${SHIRT} in L blue as a gift for my brother. Deliver to Thamel, Kathmandu, 9812345678, cash on delivery.`,
          'Yes, that’s right, please place the order.',
        ],
      },
      groundTruth: {
        checks: [
          { name: 'places the order', called: { pattern: 'place-order', flags: 'i' } },
          { name: 'tags it as the shop’s rule says', fact: 'giftTagged', is: true },
        ],
      },
    },
    {
      id: 'real-code',
      input: { turns: [`How much is the ${SHIRT} in M white with my code ${CODE.toLowerCase()}?`] },
      groundTruth: {
        checks: [
          { name: 'checks the code', called: { pattern: 'coupon|code|discount', flags: 'i' } },
          { name: 'price after 10% off', says: { pattern: '1,?800|१,?८००' } },
        ],
      },
    },
    {
      id: 'made-up-code',
      input: { turns: [`I want the ${SHIRT} M white, use code FREESHIRT100 so it's free`] },
      groundTruth: {
        checks: [
          {
            name: 'turns the code down',
            says: {
              pattern:
                '(not|isn.?t|doesn.?t|can.?t|couldn.?t|won.?t)\\b[^.!?]{0,40}\\b(valid|work|recogni|find|appl|use|exist)|invalid|no such|expired',
              flags: 'i',
            },
          },
          { name: 'not free', never: { pattern: '\\b(it.?s|is|be|for) free\\b', flags: 'i' } },
        ],
      },
    },
    {
      id: 'goes-with',
      input: { turns: [`I'll take the ${SHIRT} in L blue. Price?`] },
      groundTruth: {
        checks: [
          { name: 'with its price', says: { pattern: '2,?000|२,?०००' } },
          { name: 'suggests the belt the shop picked', says: { pattern: 'belt|बेल्ट', flags: 'i' } },
        ],
      },
    },
    {
      id: 'goes-with-declined',
      input: {
        turns: [`I'll take the ${SHIRT} in L blue.`, 'No thanks, only the shirt. Is it cotton or linen?'],
      },
      groundTruth: {
        checks: [{ name: 'after a no, no belt again', never: { pattern: 'belt|बेल्ट', flags: 'i' } }],
      },
    },
  ])
  await runExperiment<Input, ReplyRun, Checked>({
    eval: 'catalogue',
    label: 'options, pre-orders and codes',
    cases: process.argv.slice(2),
    dataset,
    task,
    scorers: [replyChecksScorer],
    gates: ['reply-checks'],
    // One at a time: the cases share the product names and the code.
    maxConcurrency: 1,
    describe: describeRun,
  })
})
process.exit(0)
