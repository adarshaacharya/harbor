import { runSchedulesHere, stopAi, watchInterruptedJobs } from '@harbor/ai'
import { getDb } from '@harbor/db'
import { openJobQueue, startWorker } from './worker.ts'

// This process fires routine schedules (Mastra's scheduler); the server only creates and edits them.
runSchedulesHere()
const boss = await openJobQueue()
const stop = await startWorker({ db: getDb(), boss })
// Background jobs a restart cut short are ended, and their owners told (agents/shop-job.ts).
watchInterruptedJobs()

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    stop()
    // Replies already running (Telegram answers, routines) finish first; they may still need the queue.
    await stopAi()
    await boss.stop()
    process.exit(0)
  })
}
