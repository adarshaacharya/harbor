import { pruneAiLogs } from '@harbor/ai'
import { log } from '@harbor/log'

const EVERY_MS = 12 * 60 * 60_000
/** A few minutes after start, so a restart loop never adds load, then twice a day. */
const FIRST_AFTER_MS = 5 * 60_000
/** Each round deletes up to 50,000 rows per table; a big backlog clears over a few rounds. */
const MAX_ROUNDS = 10

/** Clears AI logs older than AI_LOG_DAYS (see pruneAiLogs), until nothing old is left or the round cap. */
async function cleanUp() {
  const deleted = new Map<string, number>()
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const results = await pruneAiLogs()
    for (const r of results) deleted.set(r.table, (deleted.get(r.table) ?? 0) + r.deleted)
    if (results.every((r) => r.done)) break
  }
  const total = [...deleted.values()].reduce((a, b) => a + b, 0)
  if (total) log.info('[log-cleanup] cleared old AI logs', Object.fromEntries(deleted))
}

/** Keeps the database from growing with AI logs. */
export function startLogCleanup() {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    await cleanUp().catch((err) => log.error('[log-cleanup] failed', err))
    running = false
  }
  const first = setTimeout(tick, FIRST_AFTER_MS)
  const timer = setInterval(tick, EVERY_MS)
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
