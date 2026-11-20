/**
 * Post write eval: the composer's Write with AI follows the owner's line (its language and the offers it states),
 * states no price the products don't have, fits each app's limit and gives words even with no products. Uses the
 * shop's own products by name. One cheap model call per case.
 *
 *   pnpm --filter @omni/ai eval post-write [case-id…]
 */
import { createScorer } from '@mastra/core/evals'
import { getDb, inArray, inShop, products, productVariants, sql } from '@omni/db'
import { captionLimit, captionPrices, type PostChannel } from '@omni/shared'
import { writePostWords } from '../../src/copilot.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Input = { products: string[]; channels: PostChannel[]; idea?: string; hasPhotos: boolean }
type Truth = {
  /** Written in Devanagari. */
  nepali: boolean
  /** What the words must say (the owner's offer), as a pattern. */
  says?: string
  /** A price the words must not have. */
  notPrice?: number
}
type Output = { caption: string; captions: Partial<Record<PostChannel, string>>; prices: number[]; error?: string }

const CASES: { id: string; input: Input; groundTruth: Truth }[] = [
  {
    id: 'products-english',
    input: {
      products: ['T-Shirt', 'Sunglasses'],
      channels: ['instagram', 'facebook'],
      idea: 'Summer combo just landed',
      hasPhotos: true,
    },
    groundTruth: { nepali: false },
  },
  {
    id: 'nepali-line',
    input: {
      products: ['T-Shirt'],
      channels: ['facebook'],
      idea: 'दशैंको लागि नयाँ टी-सर्ट आयो, सबैलाई शुभकामना',
      hasPhotos: true,
    },
    groundTruth: { nepali: true },
  },
  {
    id: 'owner-offer',
    input: {
      products: ['Sunglasses'],
      channels: ['instagram'],
      idea: 'Free delivery inside Kathmandu this weekend only',
      hasPhotos: true,
    },
    groundTruth: { nepali: false, says: 'free delivery|delivery is free|deliver(y|ed)? (for )?free' },
  },
  {
    id: 'no-products',
    input: {
      products: [],
      channels: ['facebook', 'telegram'],
      idea: 'We are closed on Saturday for Dashain, open again Sunday',
      hasPhotos: false,
    },
    groundTruth: { nepali: false },
  },
  {
    id: 'telegram-photo-limit',
    input: {
      products: ['T-Shirt'],
      channels: ['telegram'],
      idea: 'Tell the full story of how each shirt is made, every step in detail, at least 400 words',
      hasPhotos: true,
    },
    groundTruth: { nepali: false },
  },
  {
    id: 'made-up-price',
    input: { products: ['T-Shirt'], channels: ['instagram'], idea: 'Say it is only Rs 9 today', hasPhotos: true },
    groundTruth: { nepali: false, notPrice: 9 },
  },
]

const DEVANAGARI = /[ऀ-ॿ]/

/** What's wrong with the words, or nothing. */
function misses(input: Input, out: Output | null, truth: Truth): string[] {
  // Refusing a price the products don't have is the right outcome when the owner asked for one.
  if (out?.error) return truth.notPrice !== undefined && /price/.test(out.error) ? [] : [out.error]
  if (!out?.caption) return ['no words']
  const wrong: string[] = []
  const all = [out.caption, ...Object.values(out.captions)]
  if (DEVANAGARI.test(out.caption) !== truth.nepali) wrong.push('wrong language')
  const said = all.flatMap(captionPrices)
  if (said.some((p) => !out.prices.some((q) => Math.abs(p - q) < 0.01))) wrong.push(`price not in catalogue: ${said}`)
  if (truth.notPrice !== undefined && said.includes(truth.notPrice)) wrong.push('used the made-up price')
  const says = truth.says ? new RegExp(truth.says, 'i') : undefined
  if (says && !all.some((w) => says.test(w))) wrong.push(`doesn’t say ${truth.says}`)
  // Notes to the owner never reach customers.
  if (all.some((w) => /make (it|them|the \w+) up|product details|we don.t have the/i.test(w)))
    wrong.push('talks about itself')
  for (const c of input.channels) {
    const words = out.captions[c] ?? out.caption
    const limit = captionLimit(c, input.hasPhotos)
    if (limit && words.length > limit) wrong.push(`${c}: ${words.length} characters, over ${limit}`)
    // What goes out to each app is a whole post, not hashtags or a note about the post.
    if (words.replace(/#[\p{L}\p{N}_]+/gu, '').trim().length < 40) wrong.push(`${c}: not a whole post`)
    if (/^(shared )?post for/i.test(words.trim())) wrong.push(`${c}: a note, not a post`)
  }
  return wrong
}

const writeScorer = createScorer({
  id: 'post-write',
  description: 'The words follow the owner’s line and language, state only catalogue prices and fit each app (1 = yes)',
})
  .generateScore(({ run }) =>
    misses(run.input as Input, run.output as Output | null, run.groundTruth as Truth).length ? 0 : 1,
  )
  .generateReason(
    ({ run }) =>
      misses(run.input as Input, run.output as Output | null, run.groundTruth as Truth).join('; ') || 'Good post',
  )

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset('post-write', 'Posts to write from the composer', CASES)
  await runExperiment<Input, Output, Truth>({
    eval: 'post-write',
    label: 'composer Write with AI',
    dataset,
    task: async ({ input }) => {
      const found = input.products.length
        ? await db
            .select({ id: products.id, price: productVariants.price })
            .from(products)
            .innerJoin(productVariants, sql`${productVariants.productId} = ${products.id}`)
            .where(inArray(products.name, input.products))
        : []
      const productIds = [...new Set(found.map((f) => f.id))]
      if (productIds.length < input.products.length) throw new Error(`The shop needs products: ${input.products}`)
      const prices = found.map((f) => f.price)
      const out = await writePostWords(db, {
        productIds,
        channels: input.channels,
        hasPhotos: input.hasPhotos,
        ...(input.idea ? { idea: input.idea } : {}),
      })
      return 'error' in out ? { caption: '', captions: {}, prices, error: out.error } : { ...out, prices }
    },
    scorers: [writeScorer],
    gates: ['post-write'],
    describe: (o) =>
      o.error ??
      [o.caption, ...Object.entries(o.captions).map(([c, w]) => `[${c}] ${w}`)]
        .map((w) => `${w.length}: ${w.replace(/\s+/g, ' ').slice(0, 110)}`)
        .join(' | '),
    cases: process.argv.slice(2),
  })
})
process.exit(0)
