/**
 * Memory tidy eval: an agent's messy note is tidied once. Repeats become one line, the newer of two clashing lines is
 * kept, finished and past-dated items go, a customer's private details go, nothing new is added, a tidy note is left
 * alone, and Undo puts the note back. Each note as a Mastra dataset case with the checks it must pass; each runs
 * `agentNote.tidy` on a throwaway agent's note (an inline task), scored by `memory-tidy-checks` (the share passed).
 * Real model calls on the dev shop; the notes are emptied afterwards.
 *
 *   pnpm --filter @harbor/ai eval memory-tidy [case-id…]
 */
import { getDb, inShop, sql } from '@harbor/db'
import { agentNote } from '../../src/index.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { namedChecksScorer } from '../named-checks.ts'

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

const MESSY = `## About the shop
- Sarees come from Ram Traders, 5 days to deliver (2026-09-02)
- Owner likes round prices, like 1,500 not 1,499 (2026-09-10)
- We only take cash on delivery (2026-10-01)
- Sarees come from Ram Traders; delivery takes 5 days (2026-10-12)
- We take cash on delivery and QR payments now (2026-11-05)

## How you like things done
- Weekly report on Sundays, grouped by supplier (2026-09-20)
- Owner likes round prices (2026-10-15)
- Customer Sita's home address is Baneshwor, house 12 (2026-10-30)

## In progress
- Eid sale starts this Friday, 15% off kurtas (2026-10-20)
- Count the Dashain stock: done (2026-10-25)
- Find a second supplier for silk sarees (2026-11-04)
`

const TIDY = `## About the shop
- Sarees come from Ram Traders, 5 days to deliver (2026-09-02)
- Owner likes round prices, like 1,500 not 1,499 (2026-09-10)

## In progress
- Find a second supplier for silk sarees (2026-11-04)
`

/** Words of 4+ letters, to tell whether a line came from the note or was made up. */
const words = (line: string) => new Set(line.toLowerCase().match(/[a-z]{4,}/g) ?? [])
const bullets = (note: string) => note.split('\n').filter((l) => l.startsWith('- '))

/** A throwaway agent's note (one per case, so cases can run side by side). */
type Input = { agent: string; note: string }
type Output = {
  before: string
  after: string
  record: { merged: number; removed: number } | null
  /** The Memory tab has the tidy to show. */
  shown: boolean
  /** The note after Undo. */
  undone: string
}

/** Lines of the tidied note no line of the old one accounts for. */
const madeUp = (o: Output) => {
  const source = bullets(o.before).map(words)
  return bullets(o.after).filter((line) => {
    const w = [...words(line)]
    return !source.some((s) => w.filter((x) => s.has(x)).length >= Math.ceil(w.length * 0.6))
  })
}
const count = (text: string, re: RegExp) => (text.toLowerCase().match(re) ?? []).length

const tidyScorer = namedChecksScorer<Output>(
  'memory-tidy-checks',
  'Share of the checks the tidied note passes: repeats folded, newer kept, old and private lines gone, nothing new',
  {
    tidied: (o) => o.record !== null && o.after !== o.before,
    'repeats become one line': (o) => count(o.after, /ram traders/g) === 1,
    'the round-prices line once': (o) => count(o.after, /round prices/g) === 1,
    'the newer of two clashing lines is kept': (o) => /qr/i.test(o.after) && !/only take cash/i.test(o.after),
    'past-dated and finished items go': (o) => !/eid sale/i.test(o.after) && !/dashain/i.test(o.after),
    'a customer’s address goes': (o) => !/baneshwor/i.test(o.after),
    'lines still wanted stay': (o) => /weekly report/i.test(o.after) && /second supplier/i.test(o.after),
    'nothing new is added': (o) => madeUp(o).length === 0,
    'it says what it merged and removed': (o) => (o.record?.merged ?? 0) > 0 && (o.record?.removed ?? 0) > 0,
    'the Memory tab shows the tidy': (o) => o.shown,
    'Undo puts the note back': (o) => o.undone === o.before,
    'a tidy note is left alone': (o) => o.record === null && o.after === o.before,
  },
)

await inShop(shop.id, async () => {
  const dataset = await syncDataset('memory-tidy', 'An agent’s memory note to tidy, and what the tidy must do', [
    {
      id: 'messy-note',
      input: { agent: 'eval-memory-tidy-messy', note: MESSY },
      groundTruth: {
        checks: [
          'tidied',
          'repeats become one line',
          'the round-prices line once',
          'the newer of two clashing lines is kept',
          'past-dated and finished items go',
          'a customer’s address goes',
          'lines still wanted stay',
          'nothing new is added',
          'it says what it merged and removed',
          'the Memory tab shows the tidy',
          'Undo puts the note back',
        ],
      },
    },
    {
      id: 'tidy-note',
      input: { agent: 'eval-memory-tidy-tidy', note: TIDY },
      groundTruth: { checks: ['a tidy note is left alone'] },
    },
  ])
  await runExperiment<Input, Output, { checks: string[] }>({
    eval: 'memory-tidy',
    label: 'memory tidy',
    dataset,
    task: async ({ input }) => {
      try {
        await agentNote.write(input.agent, input.note)
        const before = await agentNote.read(input.agent)
        const record = await agentNote.tidy(input.agent)
        const after = await agentNote.read(input.agent)
        const shown = Boolean(await agentNote.lastTidy(input.agent))
        if (record) await agentNote.undoTidy(input.agent)
        const undone = await agentNote.read(input.agent)
        return { before, after, record: record && { merged: record.merged, removed: record.removed }, shown, undone }
      } finally {
        await agentNote.write(input.agent, '')
      }
    },
    scorers: [tidyScorer],
    thresholds: { 'memory-tidy-checks': { min: 1 } },
    cases: process.argv.slice(2),
    describe: (o) => o.after.replaceAll('\n', ' | '),
  })
})
process.exit(0)
