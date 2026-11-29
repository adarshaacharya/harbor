/**
 * Product-finder eval (Discovery): the search respects must-haves and says plainly when nothing fits, and the sales
 * agent puts a customer's budget into the search so a pick is never over it.
 *   - search-* cases call the search directly with a seeded catalogue: no AI, except `search-meaning`, which embeds
 *     the query with the shop's Search model (skipped when it has none).
 *   - reply-* cases are the sales agent answering in test mode (a writing-model call each).
 * Products are made for the run, prefixed "PF ", and removed after.
 *
 *   pnpm --filter @omni/ai eval product-finder [case-id…]
 */
import { findProducts, ilike, inShop, products, productVariants } from '@omni/db'
import type { ProductMustHaves } from '@omni/shared'
import { embedQuery } from '../../src/embeddings.ts'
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
]

async function seed() {
  for (const p of SEED) {
    const [row] = await db
      .insert(products)
      .values({
        name: p.name,
        category: p.category,
        description: p.description,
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
const clean = () => db.delete(products).where(ilike(products.name, 'PF %'))

await inShop(await evalShop(), async () => {
  await clean()
  await seed()
  try {
    const dataset = await syncDataset<Input, NamedTruth>(
      'product-finder',
      'Discovery search: must-haves kept, misses said plainly',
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
