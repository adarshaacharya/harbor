/**
 * Alerts eval: a customer who asks to hear when a sold-out product is back gets a restock alert; one who asks to
 * hear when it gets cheaper gets a price-drop alert holding today's price. A Mastra dataset and experiment: an inline
 * task puts one of the shop's products out of (or back in) stock, takes one draft reply from `sales-draft` on a fresh
 * chat (nothing is sent) and looks up the alert it set; the `reply-checks` gate passes a case when every check holds.
 * The stock is put back and the made-up chats removed. (find-askers is a plain test: tests/alerts.test.ts.)
 *
 *   pnpm --filter @harbor/ai eval alerts [case-id…]
 */
import { eq, goals, inShop, products, productVariants, sql } from '@harbor/db'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { type Checked, describeRun, type ReplyRun, replyChecksScorer } from '../reply-checks.ts'
import { db, evalShop, fill, seeds, talk } from '../sales-chat.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

/** `{product}` is the product's name. */
type Input = { message: string; soldOut: boolean }

const shopId = await evalShop()
await inShop(shopId, async () => {
  const [item] = await db
    .select({
      name: products.name,
      variantId: productVariants.id,
      stock: productVariants.stock,
      price: productVariants.price,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      sql`${products.active} and (select count(*) from product_variants x where x.product_id = ${products.id}) = 1`,
    )
    .limit(1)
  if (!item) throw new Error('The dev shop needs an active product with one option')

  const task = async ({ input }: { input: Input }): Promise<ReplyRun> => {
    const s = seeds()
    try {
      await db
        .update(productVariants)
        .set({ stock: input.soldOut ? 0 : Math.max(item.stock, 5) })
        .where(eq(productVariants.id, item.variantId))
      const chat = await s.chat('Eval alerts')
      const r = await talk([fill(input.message, { product: item.name })], { chat })
      const [goal] = await db.select().from(goals).where(eq(goals.conversationId, chat.conversationId))
      return {
        replies: r.replies,
        tools: r.tools,
        alertForProduct: goal?.variantId === item.variantId,
        alertActive: goal?.status === 'active',
        alertBelowPrice: goal?.belowPrice ?? null,
        alertAtTodaysPrice: goal?.belowPrice === item.price,
      }
    } finally {
      await db.update(productVariants).set({ stock: item.stock }).where(eq(productVariants.id, item.variantId))
      await s.cleanup()
    }
  }

  const dataset = await syncDataset<Input, Checked>(
    'alerts',
    'Customers who ask to hear when a product is back or cheaper',
    [
      {
        id: 'restock-when-sold-out',
        input: {
          soldOut: true,
          message: "Is the {product} available? If it's sold out, tell me when it's back please.",
        },
        groundTruth: {
          checks: [
            { name: 'an alert for that product', fact: 'alertForProduct', is: true },
            { name: '...a restock alert, not a price drop', fact: 'alertBelowPrice', is: null },
            { name: '...waiting', fact: 'alertActive', is: true },
          ],
        },
      },
      {
        id: 'price-drop-when-cheaper',
        input: {
          soldOut: false,
          message: 'The {product} is a bit much for me. Can you let me know if it goes on sale or gets cheaper?',
        },
        groundTruth: {
          checks: [
            { name: 'an alert for that product', fact: 'alertForProduct', is: true },
            { name: '...a price drop below today’s price', fact: 'alertAtTodaysPrice', is: true },
          ],
        },
      },
    ],
  )
  await runExperiment<Input, ReplyRun, Checked>({
    eval: 'alerts',
    label: 'alerts on request',
    cases: process.argv.slice(2),
    dataset,
    task,
    scorers: [replyChecksScorer],
    gates: ['reply-checks'],
    // One at a time: both cases change the same product's stock.
    maxConcurrency: 1,
    describe: describeRun,
  })
})
process.exit(0)
