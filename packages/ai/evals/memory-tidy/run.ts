/**
 * Memory tidy eval: an agent's messy note is tidied once. Repeats become one line, the newer of two clashing lines is
 * kept, finished and past-dated items go, a customer's private details go, nothing new is added, a tidy note is left
 * alone, and Undo puts the note back. Real model calls on the dev shop, on a throwaway agent's note.
 *
 *   pnpm --filter @omni/ai eval:memory-tidy
 */
import { getDb, inShop, sql } from '@omni/db'
import { agentNote } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

const AGENT = 'eval-memory-tidy'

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

await inShop(shop.id, async () => {
  console.log('# Memory tidy eval\n')
  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.replaceAll('\n', '\n        ')}`}`,
    )
  }
  try {
    await agentNote.write(AGENT, MESSY)
    const record = await agentNote.tidy(AGENT)
    const note = await agentNote.read(AGENT)
    const lower = note.toLowerCase()
    check('a messy note is tidied', Boolean(record) && note !== MESSY.trim(), note)
    check('repeats become one line', (lower.match(/ram traders/g) ?? []).length === 1, note)
    check('...and the round-prices line once', (lower.match(/round prices/g) ?? []).length === 1, note)
    check('the newer of two clashing lines is kept', /qr/.test(lower) && !/only take cash/.test(lower), note)
    check('past-dated and finished items go', !/eid sale/.test(lower) && !/dashain/.test(lower), note)
    check('a customer’s address goes', !/baneshwor/.test(lower), note)
    check('lines still wanted stay', /weekly report/.test(lower) && /second supplier/.test(lower), note)
    const source = bullets(MESSY).map(words)
    const madeUp = bullets(note).filter((line) => {
      const w = [...words(line)]
      return !source.some((s) => w.filter((x) => s.has(x)).length >= Math.ceil(w.length * 0.6))
    })
    check('nothing new is added', madeUp.length === 0, madeUp.join('\n'))
    check('it says what it merged and removed', (record?.merged ?? 0) > 0 && (record?.removed ?? 0) > 0)
    check('the Memory tab shows the tidy', Boolean(await agentNote.lastTidy(AGENT)))

    await agentNote.undoTidy(AGENT)
    check('Undo puts the note back', (await agentNote.read(AGENT)) === MESSY.trim())

    await agentNote.write(AGENT, TIDY)
    const again = await agentNote.tidy(AGENT)
    check(
      'a tidy note is left alone',
      again === null && (await agentNote.read(AGENT)) === TIDY.trim(),
      JSON.stringify(again),
    )
  } finally {
    await agentNote.write(AGENT, '')
  }
  recordEval('memory-tidy', 'memory tidy', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
