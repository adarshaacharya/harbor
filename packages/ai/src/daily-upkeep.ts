import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'

let upkeep: (() => Promise<void>) | undefined

/** What the daily upkeep does (the worker sets it). Without one, this process never runs it. */
export function onDailyUpkeep(handler: () => Promise<void>) {
  upkeep = handler
}

const done = z.object({ ok: z.boolean() })

/**
 * Once a day: the worker's clean-ups (old undo history, old webhook deliveries, skipped routine runs and idle-routine
 * notes). A Mastra schedule saved in Postgres, so a restart doesn't reset the clock the way a 24-hour timer did, and
 * each fire is kept in the schedule's trigger history.
 */
export const dailyUpkeepWorkflow = createWorkflow({
  id: 'daily-upkeep',
  inputSchema: z.object({}),
  outputSchema: done,
  schedule: { cron: '30 3 * * *', timezone: 'UTC', inputData: {} },
})
  .then(
    createStep({
      id: 'upkeep',
      inputSchema: z.object({}),
      outputSchema: done,
      execute: async () => {
        if (!upkeep) throw new Error('No daily upkeep in this process')
        await upkeep()
        return { ok: true }
      },
    }),
  )
  .commit()
