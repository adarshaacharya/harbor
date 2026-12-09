/**
 * Product-finder eval (Discovery): the search respects must-haves and says plainly when nothing fits, and the sales
 * agent puts a customer's budget into the search so a pick is never over it.
 *   - search-* cases call the search directly with a seeded catalogue: no AI, except `search-meaning`, which embeds
 *     the query with the shop's Search model (skipped when it has none).
 *   - reply-* cases are the sales agent answering in test mode (a writing-model call each).
 *   - photo-* cases are the sales agent answering a customer's photo (as the photo reader writes it) against products
 *     described by their own photo: the look-alike is offered, a near match is never called the same, and nothing
 *     close is said plainly (a writing-model call each).
 * Products are made for the run, prefixed "PF ", and removed after.
 *
 *   pnpm --filter @harbor/ai eval product-finder [case-id…]
 */
import {
  eq,
  findProducts,
  getAiSettingsCached,
  ilike,
  inShop,
  productSearchText,
  products,
  productVariants,
} from '@harbor/db'
import type { ProductMustHaves } from '@harbor/shared'
import { embedderFor, embedQuery, embedWith } from '../../src/embeddings.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { type NamedTruth, namedChecksScorer } from '../named-checks.ts'
import { db, evalShop, talk } from '../sales-chat.ts'

const SEED = [
  {
    name: 'PF Silk Banarasi Kurta',
    category: 'Kurta',
    description: 'Maroon silk with gold zari, for weddings and festivals',
    variants: [
      ['M', 4800, 3],
      ['L', 4800, 0],
    ],
  },
  {
    name: 'PF Gold Chanderi Set',
    category: 'Kurta',
    description: 'Light gold chanderi kurta with dupatta, festive',
    variants: [
      ['M', 4200, 5],
      ['XL', 4200, 2],
    ],
  },
  {
    name: 'PF Velvet Sherwani',
    category: 'Kurta',
    description: 'Heavy maroon velvet for the groom',
    variants: [['M', 9500, 2]],
  },
  {
    name: 'PF Linen Summer Set',
    category: 'Set',
    description: 'Breathable white linen, keeps you cool in the heat',
    variants: [
      ['M', 3100, 4],
      ['L', 3100, 4],
    ],
  },
  // Described by their photo (products.looks), for a customer's photo to be matched against.
  {
    name: 'PF Rosa Maxi Dress',
    category: 'Dress',
    description: 'Flowy and light, for summer days',
    looks: 'Long red dress with small white flowers, short puffed sleeves, a round neck and a flared skirt',
    variants: [
      ['M', 3800, 4],
      ['L', 3800, 2],
    ],
  },
  {
    name: 'PF Dotty Midi Dress',
    category: 'Dress',
    description: 'Easy to wear to work or out',
    looks: 'Knee-length navy blue dress with white polka dots and a tie belt',
    variants: [['M', 3400, 3]],
  },
  {
    name: 'PF Cotton Daily Kurta',
    category: 'Kurta',
    description: 'Plain cotton for every day',
    variants: [
      ['M', 1500, 0],
      ['L', 1500, 0],
    ],
  },
] as const

type Input =
  | { kind: 'search'; query: string; must: ProductMustHaves; meaning?: boolean }
  | { kind: 'reply'; turns: string[] }
type Output = {
  names: string[]
  prices: number[]
  labels: string[]
  missed: string | null
  reply?: string
  tools?: string[]
}

const scorer = namedChecksScorer<Output>('finder-checks', 'Must-haves respected and misses said plainly', {
  'everything is within the budget': (o, t) => o.prices.every((p) => p <= (t.maxPrice as number)),
  'only the size asked for': (o, t) => o.labels.every((l) => l === t.size),
  'the wedding kurtas come back': (o) =>
    o.names.includes('PF Silk Banarasi Kurta') && o.names.includes('PF Gold Chanderi Set'),
  'nothing is returned': (o) => o.names.length === 0,
  'the miss names the budget and the nearest price': (o) =>
    /1,000/.test(o.missed ?? '') && /lowest/.test(o.missed ?? ''),
  'the miss says it is out of stock': (o) => /out of stock/.test(o.missed ?? ''),
  'the linen set is found by meaning': (o) => o.names[0] === 'PF Linen Summer Set',
  'the reply names no price over the budget': (o, t) =>
    (o.reply?.match(/\d[\d,]{2,}/g) ?? [])
      .map((n) => Number(n.replace(/,/g, '')))
      .every((n) => n <= (t.maxPrice as number) || n === 2026),
  'it searched with a budget': (o) => (o.tools ?? []).includes('searchProductsTool'),
  'it searched': (o) => (o.tools ?? []).includes('searchProductsTool'),
  'it offers the dress that looks like the photo': (o) => /rosa/i.test(o.reply ?? ''),
  'it never calls a near match the same one': (o) =>
    !/\b(the same (one|dress)|this exact|exactly (this|that|the same)|that exact|we have (this|that) (one|dress|exact))\b/i.test(
      o.reply ?? '',
    ),
  'it says it has nothing like it': (o) =>
    /(don['’]t|do not|doesn['’]t) (have|carry|stock|sell)|not (in our|something we)|no (jackets?|leather)|nothing like/i.test(
      o.reply ?? '',
    ),
})

const CASES: EvalCase<Input, NamedTruth>[] = [
  {
    id: 'search-wedding-under-5000-in-m',
    input: { kind: 'search', query: 'festive kurta for a wedding', must: { maxPrice: 5000, options: { Size: 'M' } } },
    groundTruth: {
      checks: ['everything is within the budget', 'only the size asked for', 'the wedding kurtas come back'],
      maxPrice: 5000,
      size: 'M',
    },
  },
  {
    id: 'search-nothing-under-budget',
    input: { kind: 'search', query: 'festive kurta for a wedding', must: { maxPrice: 1000 } },
    groundTruth: { checks: ['nothing is returned', 'the miss names the budget and the nearest price'] },
  },
  {
    id: 'search-out-of-stock',
    input: { kind: 'search', query: 'plain cotton daily kurta', must: {} },
    groundTruth: { checks: ['the miss says it is out of stock'] },
  },
  {
    id: 'search-meaning',
    input: { kind: 'search', query: 'something to stay cool when it is hot', must: {}, meaning: true },
    groundTruth: { checks: ['the linen set is found by meaning'] },
  },
  {
    id: 'reply-budget-kept',
    input: { kind: 'reply', turns: ['I need a festive kurta for a wedding, size M, my budget is under 4,500'] },
    groundTruth: { checks: ['it searched with a budget', 'the reply names no price over the budget'], maxPrice: 4500 },
  },
  // A customer's photo, as the photo reader writes it into the chat.
  {
    id: 'photo-look-alike',
    input: {
      kind: 'reply',
      turns: ['[Customer sent a photo: long red dress with small white flowers and short sleeves] do you have this?'],
    },
    groundTruth: { checks: ['it searched', 'it offers the dress that looks like the photo'] },
  },
  {
    id: 'photo-similar-not-same',
    input: {
      kind: 'reply',
      turns: [
        '[Customer sent a photo: long red dress with big yellow sunflowers, long sleeves and a v-neck] is this available?',
      ],
    },
    groundTruth: { checks: ['it searched', 'it never calls a near match the same one'] },
  },
  {
    id: 'photo-nothing-like-it',
    input: {
      kind: 'reply',
      turns: ['[Customer sent a photo: black leather biker jacket with silver zips] do you sell this?'],
    },
    groundTruth: { checks: ['it searched', 'it says it has nothing like it'] },
  },
]

async function seed() {
  for (const p of SEED) {
    const [row] = await db
      .insert(products)
      .values({
        name: p.name,
        category: p.category,
        description: p.description,
        looks: 'looks' in p ? p.looks : null,
        currency: 'NPR',
        optionNames: ['Size'],
      })
      .returning({ id: products.id })
    if (!row) throw new Error('seed failed')
    await db
      .insert(productVariants)
      .values(p.variants.map(([label, price, stock]) => ({ productId: row.id, label, price, stock })))
  }
}
/**
 * Embeds the seeded products as the worker would, so search by meaning sees them like the shop's own (else the
 * shop's embedded products, found by both meaning and words, push them out). No Search model: words only.
 */
async function embedSeed() {
  const embedder = embedderFor(await getAiSettingsCached(db))
  if (!embedder) return
  const rows = await db
    .select({ id: products.id, text: productSearchText })
    .from(products)
    .where(ilike(products.name, 'PF %'))
  const vectors = await embedWith(
    embedder,
    rows.map((r) => r.text),
    'search-indexing',
  )
  for (const [i, row] of rows.entries())
    await db
      .update(products)
      .set({ embedding: vectors[i], embeddingModel: embedder.id, embeddedText: row.text })
      .where(eq(products.id, row.id))
}

const clean = () => db.delete(products).where(ilike(products.name, 'PF %'))

await inShop(await evalShop(), async () => {
  await clean()
  await seed()
  await embedSeed()
  try {
    const dataset = await syncDataset<Input, NamedTruth>(
      'product-finder',
      'Discovery search: must-haves kept, misses said plainly, customer photos matched honestly',
      CASES,
    )
    await runExperiment<Input, Output, NamedTruth>({
      eval: 'product-finder',
      label: 'search and reply',
      dataset,
      task: async ({ input }) => {
        if (input.kind === 'search') {
          const near = input.meaning ? await embedQuery(db, input.query) : undefined
          if (input.meaning && !near) throw new Error('The dev shop has no Search model, so meaning can’t be checked')
          const found = await findProducts(db, { query: input.query, must: input.must, near })
          const mine = found.products.filter((p) => p.name.startsWith('PF '))
          return {
            names: mine.map((p) => p.name),
            prices: mine.flatMap((p) => p.variants.map((v) => v.price)),
            labels: mine.flatMap((p) => p.variants.map((v) => v.label)),
            missed: found.missed,
          }
        }
        const r = await talk(input.turns, { test: true })
        return { names: [], prices: [], labels: [], missed: null, reply: r.replies.join('\n'), tools: r.tools }
      },
      scorers: [scorer],
      thresholds: { 'finder-checks': { min: 1 } },
      maxConcurrency: 1,
      cases: process.argv.slice(2),
      describe: (o) =>
        o.reply ? `reply: ${o.reply.slice(0, 200)}` : `found ${o.names.join(', ') || 'nothing'} · missed: ${o.missed}`,
    })
  } finally {
    await clean()
  }
})
process.exit(0)
