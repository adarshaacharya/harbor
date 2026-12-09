/**
 * Checks the per-chat AI budget on the dev data: a chat with AI use in the last 24 hours is over a tiny cap, a chat
 * without any is under, and with no cap nothing is ever over. The shop's cap is put back afterwards.
 *
 *   pnpm --filter @harbor/db check:chat-limit
 */

import { log } from '@harbor/log'
import { aiSettings, chatOverLimit, clearAiSettingsCache, getDb, inShop, sql } from '../src/index.ts'

const db = getDb()
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

log.info('# Per-chat AI budget checks\n')
const { rows } = await db.execute<{ shop_id: string; conversation_id: string }>(sql`
  select shop_id, conversation_id from ai_usage
  where conversation_id is not null and created_at > now() - interval '24 hours' limit 1`)
const row = rows[0]
if (!row) {
  log.info('No chat used the AI in the last 24 hours: nothing to check with.')
  process.exit(0)
}
await inShop(row.shop_id, async () => {
  const [before] = await db.select({ limit: aiSettings.chatDailyLimit }).from(aiSettings)
  const setCap = async (cap: number | null) => {
    await db.update(aiSettings).set({ chatDailyLimit: cap })
    clearAiSettingsCache()
  }
  try {
    await setCap(0.000001)
    const over = await chatOverLimit(db, row.conversation_id)
    check('a chat with AI use today is over a tiny cap', over !== null, JSON.stringify(over))
    const { rows: quiet } = await db.execute<{ id: string }>(sql`
      select c.id from conversations c where not exists (select 1 from ai_usage u
        where u.conversation_id = c.id and u.created_at > now() - interval '24 hours') limit 1`)
    if (quiet[0]) check('a chat without AI use today is under', (await chatOverLimit(db, quiet[0].id)) === null)
    await setCap(null)
    check('with no cap, never over', (await chatOverLimit(db, row.conversation_id)) === null)
  } finally {
    await setCap(before?.limit ?? 1)
  }
})
log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
