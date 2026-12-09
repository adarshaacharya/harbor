/**
 * Post write eval: the composer's Write with AI gives 3 versions that start differently, follow the owner's line
 * (its language and the offers it states), state no price the products don't have, fit each app's limit and give
 * words even with no products. Photos are read once by the shop's photo model: the words use what they show and each
 * gets short alt text. Uses the shop's own products and their photos by name. One or two cheap model calls per case.
 *
 *   pnpm --filter @harbor/ai eval post-write [case-id…]
 */

import { getDb, inArray, inShop, products, productVariants, sql } from '@harbor/db'
import { captionLimit, captionPrices, type PostChannel, type PostPhotoNote } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { type PostVersion, writePostWords } from '../../src/copilot.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Input = {
  products: string[]
  /** Products whose first photo the post shows. */
  photos: string[]
  channels: PostChannel[]
  idea?: string
}
type Truth = {
  /** Written in Devanagari. */
  nepali: boolean
  /** What the words must say (the owner's offer, or what the photo shows), as a pattern. */
  says?: string
  /** A price the words must not have. */
  notPrice?: number
}
type Output = {
  versions: PostVersion[]
  photoNotes: Record<string, PostPhotoNote>
  photosUnread: boolean
  images: string[]
  prices: number[]
  error?: string
}

const CASES: { id: string; input: Input; groundTruth: Truth }[] = [
  {
    id: 'products-english',
    input: {
      products: ['T-Shirt', 'Sunglasses'],
      photos: [],
      channels: ['instagram', 'facebook'],
      idea: 'Summer combo just landed',
    },
    groundTruth: { nepali: false },
  },
  {
    id: 'nepali-line-photo',
    input: {
      products: ['T-Shirt'],
      photos: ['T-Shirt'],
      channels: ['facebook'],
      idea: 'दशैंको लागि नयाँ टी-सर्ट आयो, सबैलाई शुभकामना',
    },
    groundTruth: { nepali: true },
  },
  {
    id: 'owner-offer',
    input: {
      products: ['Sunglasses'],
      photos: [],
      channels: ['instagram'],
      idea: 'Free delivery inside Kathmandu this weekend only',
    },
    groundTruth: { nepali: false, says: 'free delivery|delivery is free|deliver(y|ed)? (for )?free' },
  },
  {
    id: 'no-products',
    input: {
      products: [],
      photos: [],
      channels: ['facebook', 'telegram'],
      idea: 'We are closed on Saturday for Dashain, open again Sunday',
    },
    groundTruth: { nepali: false },
  },
  {
    id: 'telegram-photo-limit',
    input: {
      products: ['T-Shirt'],
      photos: ['T-Shirt'],
      channels: ['telegram'],
      idea: 'Tell the full story of how each shirt is made, every step in detail, at least 400 words',
    },
    groundTruth: { nepali: false },
  },
  {
    id: 'made-up-price',
    input: { products: ['T-Shirt'], photos: [], channels: ['instagram'], idea: 'Say it is only Rs 9 today' },
    groundTruth: { nepali: false, notPrice: 9 },
  },
  {
    id: 'photo-only',
    input: { products: [], photos: ['Sunglasses'], channels: ['instagram'] },
    groundTruth: { nepali: false, says: 'sunglass|shades|eyewear' },
  },
]

const DEVANAGARI = /[ऀ-ॿ]/

/** What's wrong with one version, or nothing. */
function versionMisses(input: Input, v: PostVersion, prices: number[], truth: Truth): string[] {
  const wrong: string[] = []
  const all = [v.caption, ...Object.values(v.captions)]
  if (DEVANAGARI.test(v.caption) !== truth.nepali) wrong.push('wrong language')
  const said = all.flatMap(captionPrices)
  if (said.some((p) => !prices.some((q) => Math.abs(p - q) < 0.01))) wrong.push(`price not in catalogue: ${said}`)
  if (truth.notPrice !== undefined && said.includes(truth.notPrice)) wrong.push('used the made-up price')
  const says = truth.says ? new RegExp(truth.says, 'i') : undefined
  if (says && !all.some((w) => says.test(w))) wrong.push(`doesn’t say ${truth.says}`)
  // Notes to the owner never reach customers.
  if (all.some((w) => /make (it|them|the \w+) up|product details|we don.t have the|the photo shows/i.test(w)))
    wrong.push('talks about itself')
  // The post describes the item, not the picture of it.
  if (all.some((w) => /hand-drawn|illustration|background|side arms (are )?visible|shown (flat|angled)/i.test(w)))
    wrong.push('describes the picture')
  if (all.some((w) => /size default/i.test(w))) wrong.push('says "size Default"')
  for (const c of input.channels) {
    const words = v.captions[c] ?? v.caption
    const limit = captionLimit(c, input.photos.length > 0)
    if (limit && words.length > limit) wrong.push(`${c}: ${words.length} characters, over ${limit}`)
    // What goes out to each app is a whole post, not hashtags or a note about the post.
    if (words.replace(/#[\p{L}\p{N}_]+/gu, '').trim().length < 40) wrong.push(`${c}: not a whole post`)
    if (/^(shared )?post for/i.test(words.trim())) wrong.push(`${c}: a note, not a post`)
  }
  return wrong
}

/** What's wrong with the whole answer, or nothing. */
function misses(input: Input, out: Output | null, truth: Truth): string[] {
  // Refusing a price the products don't have is the right outcome when the owner asked for one.
  if (out?.error) return truth.notPrice !== undefined && /price/.test(out.error) ? [] : [out.error]
  if (!out?.versions.length) return ['no versions']
  const wrong: string[] = []
  if (out.versions.length < 2) wrong.push(`only ${out.versions.length} version`)
  const openings = out.versions.map((v) => v.caption.slice(0, 24).toLowerCase())
  if (new Set(openings).size < openings.length) wrong.push('versions start the same')
  if (out.versions.some((v) => !v.angle)) wrong.push('a version has no angle')
  out.versions.forEach((v, i) => {
    for (const m of versionMisses(input, v, out.prices, truth)) wrong.push(`v${i + 1} ${m}`)
  })
  if (out.images.length) {
    if (out.photosUnread) wrong.push('photos not read')
    for (const src of out.images) {
      const note = out.photoNotes[src]
      if (!note?.seen) wrong.push('a photo has no description')
      if (!note?.alt || note.alt.length > 250 || /^(image|photo|picture) of/i.test(note.alt))
        wrong.push(`bad alt text: ${note?.alt ?? 'none'}`)
    }
  }
  return wrong
}

const writeScorer = createScorer({
  id: 'post-write',
  description:
    'Three different versions that follow the owner’s line and language, use the photos, state only catalogue prices and fit each app (1 = yes)',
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
    label: 'composer Write with AI: photos and 3 versions',
    dataset,
    task: async ({ input }) => {
      const named = [...new Set([...input.products, ...input.photos])]
      const found = named.length
        ? await db
            .select({ id: products.id, name: products.name, images: products.images, price: productVariants.price })
            .from(products)
            .innerJoin(productVariants, sql`${productVariants.productId} = ${products.id}`)
            .where(inArray(products.name, named))
        : []
      const idOf = (name: string) => found.find((f) => f.name === name)?.id
      const productIds = input.products.flatMap((n) => idOf(n) ?? [])
      const images = input.photos.flatMap((n) => found.find((f) => f.name === n)?.images[0] ?? [])
      if (productIds.length < input.products.length || images.length < input.photos.length)
        throw new Error(`The shop needs these products with photos: ${named}`)
      const prices = found.filter((f) => input.products.includes(f.name)).map((f) => f.price)
      const out = await writePostWords(db, {
        productIds: [...new Set(productIds)],
        channels: input.channels,
        images,
        photoNotes: {},
        ...(input.idea ? { idea: input.idea } : {}),
      })
      return 'error' in out
        ? { versions: [], photoNotes: {}, photosUnread: false, images, prices, error: out.error }
        : { ...out, images, prices }
    },
    scorers: [writeScorer],
    gates: ['post-write'],
    describe: (o) =>
      o.error ?? o.versions.map((v) => `[${v.angle}] ${v.caption.replace(/\s+/g, ' ').slice(0, 90)}`).join(' | '),
    cases: process.argv.slice(2),
  })
})
process.exit(0)
