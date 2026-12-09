import { runSchedulesHere, stopAi, watchInterruptedJobs } from '@harbor/ai'
import { getDb, migrateDb } from '@harbor/db'
import { startServer } from '@harbor/server/server'
import { openJobQueue, startWorker } from '@harbor/worker/worker'

/**
 * The web app and the worker in one process, for hosts that run a single service (one disk for uploaded files,
 * one bill) and for small servers. A busy shop runs them as two: apps/server and apps/worker.
 */

// Before anything starts the AI: this process fires routine schedules too.
runSchedulesHere()
const db = getDb()
await migrateDb(db)
const boss = await openJobQueue()

const server = await startServer({ db, boss })
const stopWorker = await startWorker({ db, boss })
// Background jobs a restart cut short are ended, and their owners told (agents/shop-job.ts).
watchInterruptedJobs()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    // No new requests and no new checks; replies already running finish first, and may still need the queue.
    server.close()
    stopWorker()
    await stopAi()
    await server.stop()
    await boss.stop()
    process.exit(0)
  })
}
