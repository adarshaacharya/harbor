import { getDb, inShop, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import type { Ending } from './finish.ts'
import { endFollowUp, wakeFollowUp } from './run.ts'
import { ORDER_STOPS, REPLIED } from './stops.ts'

/** Due follow-ups woken per sweep; the rest wait for the next one, a minute later. */
const BATCH = 10

type Found = { id: string; shop_id: string }

/** Runs `act` on each follow-up in its shop; returns how many it acted on. One that fails is tried next sweep. */
async function each<T extends Found>(rows: T[], act: (row: T) => Promise<boolean>) {
  let done = 0
  for (const row of rows) {
    try {
      if (await inShop(row.shop_id, () => act(row))) done++
    } catch (err) {
      log.error(`[follow-up] sweep failed on ${row.id}`, err)
    }
  }
  return done
}
const end = (ending: Ending) => (row: Found) => endFollowUp(row.id, ending)

/**
 * Follow-ups whose stop conditions came true end (the order was paid, cancelled or went out; the customer wrote
 * back; it ran out of time), and ones waiting for a restock or a price drop become due. Replies and order changes
 * end them as they happen (stops.ts); this catches any the worker missed while it was down.
 */
async function settle() {
  const db = getDb()
  let ended = 0
  for (const [stop, { holds, ending }] of Object.entries(ORDER_STOPS)) {
    const { rows } = await db.execute<Found>(sql`
      select g.id, g.shop_id from goals g join orders o on o.id = g.order_id
      where g.status = 'active' and ${stop} = any(g.stop_when) and ${holds}`)
    ended += await each(rows, end(ending))
  }
  const { rows: replied } = await db.execute<Found>(sql`
    select g.id, g.shop_id from goals g where g.status = 'active' and 'replied' = any(g.stop_when)
      and exists (select 1 from messages m where m.conversation_id = g.conversation_id
        and m.direction = 'inbound' and m.created_at > g.created_at)`)
  ended += await each(replied, end(REPLIED))
  const { rows: overdue } = await db.execute<Found & { waited_for_stock: boolean }>(sql`
    select id, shop_id, variant_id is not null and attempts = 0 as waited_for_stock
    from goals where status = 'active' and deadline_at < now()`)
  ended += await each(overdue, (g) =>
    endFollowUp(g.id, {
      status: 'failed',
      outcome: g.waited_for_stock ? 'It did not come back in time' : 'Ran out of time',
    }),
  )
  // Back in stock, or cheaper than when the customer asked: due now.
  await db.execute(sql`
    update goals g set next_check_at = now() from product_variants v
    where g.variant_id = v.id and g.status = 'active' and g.next_check_at is null and g.attempts = 0
      and ((g.below_price is null and v.stock > 0) or (g.below_price is not null and v.price < g.below_price))`)
  return ended
}

/** Claims due follow-ups (so two sweeps never wake one twice) and wakes each in its shop. */
async function wakeDue() {
  const { rows } = await getDb().execute<Found>(sql`
    update goals set next_check_at = null where id in (
      select id from goals where status = 'active' and next_check_at <= now()
      order by next_check_at limit ${BATCH} for update skip locked)
    returning id, shop_id`)
  return each(rows, (g) => wakeFollowUp(g.id, { kind: 'due' }))
}

const swept = z.object({ ended: z.number(), woken: z.number() })

/**
 * Every minute, in the worker (the process that runs schedules): wakes follow-ups that are due or should end.
 * Mastra has no timer that outlives the process, so waiting follow-ups are suspended runs and this sweep is their
 * clock. Each sweep is a run with its counts, in Studio's schedule history.
 */
export const followUpSweeperWorkflow = createWorkflow({
  id: 'follow-up-sweeper',
  inputSchema: z.object({}),
  outputSchema: swept,
  schedule: { cron: '* * * * *', timezone: 'UTC', inputData: {} },
})
  .then(
    createStep({
      id: 'sweep',
      inputSchema: z.object({}),
      outputSchema: swept,
      execute: async () => ({ ended: await settle(), woken: await wakeDue() }),
    }),
  )
  .commit()
