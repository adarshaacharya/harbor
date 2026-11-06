/**
 * Routine skips eval: when a routine does nothing, it says why. A follow-up that doesn't start is recorded with the
 * customer and the reason; a paused shop and a run still going are recorded too; the routine's health names setup
 * it needs and counts skips by why; one that's had nothing to do for two weeks gets one note, not two.
 *
 * Throwaway routines in the dev shop, removed afterwards. No AI calls.
 *
 *   pnpm --filter @omni/ai eval:routine-skips
 */
import { randomUUID } from 'node:crypto'
import {
  aiSettings,
  clearAiSettingsCache,
  eq,
  getAiSettings,
  getDb,
  inArray,
  inShop,
  notifications,
  routineHealth,
  routineRuns,
  routines,
  sql,
} from '@omni/db'
import { nudgeIdleRoutines } from '../../../../apps/worker/src/routines.ts'
import { runRoutine } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
// A paid order with a chat and a customer, so a follow-up for unpaid orders has a reason to skip it.
const { rows } = await db.execute<{ shop: string; id: string; number: number; customer: string }>(sql`
  select o.shop_id as shop, o.id, o.number, c.name as customer
  from orders o join contacts c on c.id = o.contact_id
  where o.payment_status = 'paid' and o.conversation_id is not null and c.name is not null limit 1`)
const order = rows[0]
if (!order) throw new Error('The dev shop needs a paid order with a chat')

await inShop(order.shop, async () => {
  console.log('# Routine skips eval\n')
  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
  }
  const made: string[] = []
  const make = async (values: Partial<typeof routines.$inferInsert>) => {
    const [row] = await db
      .insert(routines)
      .values({ name: 'Eval routine', instructions: 'Eval', trigger: { type: 'daily', time: '09:00' }, ...values })
      .returning()
    if (!row) throw new Error('routine insert failed')
    made.push(row.id)
    return row
  }
  const { autopilotPaused } = await getAiSettings(db)
  const pause = async (paused: boolean) => {
    await db.update(aiSettings).set({ autopilotPaused: paused })
    clearAiSettingsCache()
  }

  try {
    await pause(false)
    // 1. A follow-up for unpaid orders, on a paid one.
    const followUp = await make({
      trigger: { type: 'event', event: 'order.paid' },
      followUp: {
        firstAfterHours: 3,
        gapHours: 20,
        maxMessages: 1,
        giveUpAfterDays: 3,
        onlyIf: ['unpaid'],
        stopWhen: [],
        cooldownDays: 0,
      },
      agentKey: 'sales',
    })
    const skipped = await runRoutine({
      routineId: followUp.id,
      source: 'event',
      key: `eval:${randomUUID()}`,
      event: { id: randomUUID(), type: 'order.paid', subjectId: order.id, summary: `Order #${order.number} paid` },
    })
    check(
      'a follow-up that doesn’t start is recorded, with who and why',
      skipped?.run.status === 'skipped' &&
        skipped.run.error === 'The order is already paid' &&
        skipped.run.report === order.customer,
      JSON.stringify(skipped?.run),
    )

    // 2. All routines paused.
    const job = await make({})
    await pause(true)
    const paused = await runRoutine({ routineId: job.id, source: 'schedule', key: `eval:${randomUUID()}` })
    await pause(false)
    check(
      'a run while routines are paused is recorded as skipped',
      paused?.run.status === 'skipped' && paused.run.error === 'All routines are paused',
      JSON.stringify(paused?.run),
    )

    // 3. The last run is still going.
    await db.insert(routineRuns).values({ routineId: job.id, source: 'schedule', key: `eval:${randomUUID()}` })
    const busy = await runRoutine({ routineId: job.id, source: 'schedule', key: `eval:${randomUUID()}` })
    check(
      'a run while the last is still going is recorded as skipped',
      busy?.run.status === 'skipped' && busy.run.error === 'The last run was still going',
      JSON.stringify(busy?.run),
    )

    // 4. Health: setup it needs, and skips counted by why.
    const carts = await make({ trigger: { type: 'event', event: 'checkout.abandoned' } })
    const noStore = await routineHealth(db, carts, null)
    check('left checkouts without Shopify say to connect it', /shopify/i.test(noStore.needs ?? ''), noStore.needs ?? '')
    const shopify = await routineHealth(db, carts, { kind: 'shopify', lastError: null })
    check(
      '...and with it, it says what it waits for',
      shopify.needs === null && Boolean(shopify.waitingFor?.event),
      JSON.stringify(shopify),
    )
    const jobHealth = await routineHealth(db, job, null)
    check(
      'skips are counted by why',
      jobHealth.skipped.total === 2 && jobHealth.skipped.reasons.length === 2,
      JSON.stringify(jobHealth.skipped),
    )

    // 5. Two weeks with nothing to do: one note, then none for a month.
    const idle = await make({
      name: 'Eval idle routine',
      trigger: { type: 'event', event: 'checkout.abandoned' },
      createdAt: new Date(Date.now() - 20 * 86_400_000),
    })
    const notesOf = () => db.select().from(notifications).where(eq(notifications.routineId, idle.id))
    await nudgeIdleRoutines(db)
    const first = await notesOf()
    check(
      'a routine idle for two weeks gets a note saying why',
      first.length > 0 && first.every((n) => /anything to do/.test(n.body)),
      first[0]?.body ?? 'no note',
    )
    await nudgeIdleRoutines(db)
    check('...only once', (await notesOf()).length === first.length)
    check(
      'a busy routine gets no note',
      (await db.select().from(notifications).where(eq(notifications.routineId, job.id))).length === 0,
    )
  } finally {
    await pause(autopilotPaused)
    if (made.length) {
      await db.delete(notifications).where(inArray(notifications.routineId, made))
      await db.delete(routines).where(inArray(routines.id, made))
    }
  }
  recordEval('routine-skips', 'routine skips', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
