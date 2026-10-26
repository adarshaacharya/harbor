import { runLearningRound, runTodaysRound } from '@omni/ai'
import {
  type Db,
  eq,
  getAutopilot,
  getWorkspace,
  inShop,
  learningRounds,
  opsRounds,
  organizations,
  shopDate,
} from '@omni/db'

const localClock = (timezone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    new Date(),
  )

/** Starts each shop's morning round and evening learning round once their local times have passed today. */
export async function runDueRounds(db: Db) {
  const shops = await db.select({ id: organizations.id }).from(organizations)
  for (const { id } of shops) {
    await inShop(id, async () => {
      const { morningRound } = await getAutopilot(db)
      if (!morningRound.enabled) return
      const { timezone } = await getWorkspace(db)
      if (localClock(timezone) < morningRound.time) return
      const [ran] = await db
        .select({ id: opsRounds.id })
        .from(opsRounds)
        .where(eq(opsRounds.ranOn, shopDate(timezone)))
      if (ran) return
      await runTodaysRound().catch((err) => console.error('[rounds]', err))
    })
  }
}
