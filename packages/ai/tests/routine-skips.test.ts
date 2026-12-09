/**
 * Routine skips: when a routine does nothing, it says why. A follow-up that doesn't start is recorded with the
 * customer and the reason; a paused shop and a run still going are recorded too; the routine's health names setup it
 * needs and counts skips by why; one that's had nothing to do for two weeks gets one note, not two.
 *
 * Throwaway routines in the dev shop, removed afterwards. Every run here skips before the AI would start.
 */
import { randomUUID } from 'node:crypto'
import {
  aiSettings,
  clearAiSettingsCache,
  eq,
  getAiSettings,
  getDb,
  inArray,
  notifications,
  routineHealth,
  routineRuns,
  routines,
  sql,
} from '@harbor/db'
import { expect, it } from 'vitest'
import { nudgeIdleRoutines } from '../../../apps/worker/src/routines.ts'
import { runRoutine } from '../src/index.ts'
import { inDevShop } from './shop.ts'

type Routine = typeof routines.$inferSelect

/** Runs `fn` with routines switched on, making throwaway routines; puts the pause back and removes them after. */
function withRoutines(
  fn: (make: (values: Partial<typeof routines.$inferInsert>) => Promise<Routine>) => Promise<void>,
) {
  return inDevShop(async () => {
    const db = getDb()
    const made: string[] = []
    const { autopilotPaused } = await getAiSettings(db)
    await pause(false)
    try {
      await fn(async (values) => {
        const [row] = await db
          .insert(routines)
          .values({ name: 'Test routine', instructions: 'Test', trigger: { type: 'daily', time: '09:00' }, ...values })
          .returning()
        if (!row) throw new Error('routine insert failed')
        made.push(row.id)
        return row
      })
    } finally {
      await pause(autopilotPaused)
      if (made.length) {
        await db.delete(notifications).where(inArray(notifications.routineId, made))
        await db.delete(routines).where(inArray(routines.id, made))
      }
    }
  })
}

async function pause(paused: boolean) {
  await getDb().update(aiSettings).set({ autopilotPaused: paused })
  clearAiSettingsCache()
}

/** A routine skipped twice: once while all routines were paused, once while its last run was still going. */
async function skippedTwice(make: (values: Partial<typeof routines.$inferInsert>) => Promise<Routine>) {
  const job = await make({})
  await pause(true)
  const paused = await runRoutine({ routineId: job.id, source: 'schedule', key: `test:${randomUUID()}` })
  await pause(false)
  await getDb()
    .insert(routineRuns)
    .values({ routineId: job.id, source: 'schedule', key: `test:${randomUUID()}` })
  const busy = await runRoutine({ routineId: job.id, source: 'schedule', key: `test:${randomUUID()}` })
  return { job, paused, busy }
}

it('records a follow-up that doesn’t start, with who and why', () =>
  withRoutines(async (make) => {
    // A paid order with a chat and a customer, so a follow-up for unpaid orders has a reason to skip it.
    const { rows } = await getDb().execute<{ id: string; number: number; customer: string }>(sql`
      select o.id, o.number, c.name as customer
      from orders o join contacts c on c.id = o.contact_id
      where o.payment_status = 'paid' and o.conversation_id is not null and c.name is not null limit 1`)
    const order = rows[0]
    if (!order) throw new Error('The dev shop needs a paid order with a chat')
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
      key: `test:${randomUUID()}`,
      event: { id: randomUUID(), type: 'order.paid', subjectId: order.id, summary: `Order #${order.number} paid` },
    })
    expect(skipped?.run).toMatchObject({
      status: 'skipped',
      error: 'The order is already paid',
      report: order.customer,
    })
  }))

it('records a run while routines are paused, and one while the last is still going, as skipped', () =>
  withRoutines(async (make) => {
    const { paused, busy } = await skippedTwice(make)
    expect(paused?.run).toMatchObject({ status: 'skipped', error: 'All routines are paused' })
    expect(busy?.run).toMatchObject({ status: 'skipped', error: 'The last run was still going' })
  }))

it('says left checkouts need Shopify, and with it what they wait for', () =>
  withRoutines(async (make) => {
    const db = getDb()
    const carts = await make({ trigger: { type: 'event', event: 'checkout.abandoned' } })
    expect((await routineHealth(db, carts, null)).needs).toMatch(/shopify/i)
    const shopify = await routineHealth(db, carts, { kind: 'shopify', lastError: null })
    expect(shopify.needs).toBeNull()
    expect(shopify.waitingFor?.event).toBeTruthy()
  }))

it('counts skips by why', () =>
  withRoutines(async (make) => {
    const { job } = await skippedTwice(make)
    const health = await routineHealth(getDb(), job, null)
    expect(health.skipped.total).toBe(2)
    expect(health.skipped.reasons).toHaveLength(2)
  }))

it('gives a routine idle for two weeks one note saying why, and a busy one none', () =>
  withRoutines(async (make) => {
    const db = getDb()
    const { job } = await skippedTwice(make)
    const idle = await make({
      name: 'Test idle routine',
      trigger: { type: 'event', event: 'checkout.abandoned' },
      createdAt: new Date(Date.now() - 20 * 86_400_000),
    })
    const notesOf = (id: string) => db.select().from(notifications).where(eq(notifications.routineId, id))
    await nudgeIdleRoutines(db)
    const first = await notesOf(idle.id)
    expect(first.length).toBeGreaterThan(0)
    for (const n of first) expect(n.body).toMatch(/anything to do/)

    await nudgeIdleRoutines(db)
    expect(await notesOf(idle.id)).toHaveLength(first.length)
    expect(await notesOf(job.id)).toHaveLength(0)
  }))
