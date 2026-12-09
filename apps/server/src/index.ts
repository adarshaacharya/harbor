import { setJobQueue, stopAi, watchInterruptedJobs } from '@harbor/ai'
import { getDb, migrateDb } from '@harbor/db'
import { env } from '@harbor/env'
import { log } from '@harbor/log'
import { QUEUE_POLICIES, QUEUES } from '@harbor/shared'
import { PgBoss } from 'pg-boss'
import { startServer } from './server.ts'

const db = getDb()
await migrateDb(db)

const boss = new PgBoss(env.DATABASE_URL)
boss.on('error', (err) => log.error('[pg-boss]', err))
await boss.start()
// The assistant's tools queue jobs (sending a message, receiving a return) through it.
setJobQueue(boss)
for (const queue of Object.values(QUEUES)) await boss.createQueue(queue, { policy: QUEUE_POLICIES[queue] })

const server = await startServer({ db, boss })
// Background jobs a restart cut short are ended, and their owners told (agents/shop-job.ts).
watchInterruptedJobs()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    // No new requests; assistant replies already streaming finish and are saved before the process exits.
    server.close()
    await stopAi()
    await server.stop()
    await boss.stop()
    process.exit(0)
  })
}
