/**
 * Updates eval: a routine run says plainly how it went. A routine with nothing to report says Nothing to do, one
 * that finds something says Found something, and a run by hand counts as already seen. The routines are removed after.
 * (A run that leaves posts waiting for the owner says Needs you: see the posts eval.)
 *
 *   pnpm --filter @omni/ai eval:updates
 */
import { eq, getDb, inShop, routines, sql } from '@omni/db'
import type { RoutineTemplate } from '@omni/shared'
import { agentNote } from '../../src/index.ts'
import { addRoutineFromTemplate, runRoutine } from '../../src/routines/run.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
let total = 0
const check = (label: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
}

const routine = (key: string, name: string, instructions: string): RoutineTemplate => ({
  key,
  name,
  description: '',
  instructions,
  trigger: { type: 'daily', time: '08:00' },
  followUp: null,
  toolsets: ['shop'],
  notify: 'needed',
  channels: ['inbox'],
  installed: false,
})

await inShop(shop.id, async () => {
  const savedNote = await agentNote.read('assistant')
  const made: string[] = []
  const run = async (template: RoutineTemplate) => {
    const added = await addRoutineFromTemplate(template, { enabled: false })
    made.push(added.id)
    const result = await runRoutine({ routineId: added.id, source: 'manual', key: `eval:${Date.now()}` })
    return result?.run
  }
  try {
    console.log('# Updates eval\n')
    const calm = await run(
      routine(
        'eval-calm',
        'Very old orders',
        'Look for orders placed more than 50 years ago. There never are any: then report that all is calm, with needsAttention false.',
      ),
    )
    check('nothing to report: says Nothing to do', calm?.outcome === 'nothing', `${calm?.outcome} · ${calm?.report}`)
    check('run by hand: already seen', Boolean(calm?.seenAt))

    const found = await run(
      routine(
        'eval-found',
        'Product count',
        'Count the shop’s active products and tell the owner the number. The owner wants this every time, so needsAttention is true.',
      ),
    )
    check('found something: says Found something', found?.outcome === 'found', `${found?.outcome} · ${found?.report}`)
  } finally {
    for (const id of made) await db.delete(routines).where(eq(routines.id, id))
    await agentNote.write('assistant', savedNote)
  }
})

console.log(`\n${passed}/${total} passed`)
recordEval('updates', 'routine updates', passed, total)
process.exit(passed === total ? 0 : 1)
