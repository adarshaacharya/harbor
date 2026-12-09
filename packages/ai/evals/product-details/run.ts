/**
 * Product-details eval: the AI fills in a product's details from its own words (Manifest's Foundation), finding what
 * the words say and inventing nothing they don't. Each case adds a product for the run (no photo), removed after.
 *
 *   pnpm --filter @harbor/ai eval product-details [case-id…]
 */
import { eq, getDb, inShop, products, sql } from '@harbor/db'
import { suggestProductDetails } from '../../src/product-details.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import { type NamedTruth, namedChecksScorer } from '../named-checks.ts'

type Input = { name: string; description: string }
type Output = { details: Record<string, string> }
type Truth = NamedTruth & { has: Record<string, RegExp>; never: RegExp[] }

const find = (o: Output, name: RegExp) => Object.entries(o.details).find(([k]) => name.test(k))?.[1] ?? ''
const scorer = namedChecksScorer<Output>('product-details-checks', 'Details from the words, nothing invented', {
  'finds what the words say': (o, t) =>
    Object.entries((t as Truth).has).every(([name, value]) => value.test(find(o, new RegExp(name, 'i')))),
  'invents nothing': (o, t) => (t as Truth).never.every((n) => !Object.keys(o.details).some((k) => n.test(k))),
  'from text only (no photo)': (o) => Object.keys(o.details).length <= 10,
})

const CASES: EvalCase<Input, Truth>[] = [
  {
    id: 'messy-kurta',
    input: {
      name: 'Kurta set',
      description: 'KURTA SET!!! pure cotton, regular fit, blue w/ white print. machine wash cold. ships in 2 days',
    },
    groundTruth: {
      checks: ['finds what the words say', 'invents nothing', 'from text only (no photo)'],
      has: { 'fabric|material': /cotton/i, fit: /regular/i, care: /wash/i },
      never: [/occasion/i, /weight/i],
    },
  },
  {
    id: 'earrings',
    input: { name: 'Silver jhumka earrings', description: 'Handmade 925 silver jhumka with tiny bells. Lightweight.' },
    groundTruth: {
      checks: ['finds what the words say', 'invents nothing'],
      has: { 'material|metal': /silver|925/i },
      never: [/size/i, /colour|color/i],
    },
  },
  {
    id: 'name-only',
    input: { name: 'Gift card', description: '' },
    groundTruth: { checks: ['invents nothing'], has: {}, never: [/fabric|material|size|colour|color|fit|care/i] },
  },
]

const { rows: shops } = await getDb().execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const db = getDb()
  const dataset = await syncDataset('product-details', 'The AI fills in product details from their words', CASES)
  await runExperiment<Input, Output, Truth>({
    eval: 'product-details',
    label: 'details from words',
    dataset,
    task: async ({ input }) => {
      const [made] = await db
        .insert(products)
        .values({ name: `${input.name} (eval)`, description: input.description, currency: 'NPR', active: false })
        .returning({ id: products.id })
      if (!made) throw new Error('insert')
      try {
        const s = await suggestProductDetails(db, made.id)
        return { details: Object.fromEntries(s.details.map((d) => [d.name, d.value])) }
      } finally {
        await db.delete(products).where(eq(products.id, made.id))
      }
    },
    scorers: [scorer],
    thresholds: { 'product-details-checks': { min: 1 } },
    cases: process.argv.slice(2),
    describe: (o) => JSON.stringify(o.details).slice(0, 160),
  })
})
process.exit(0)
