/**
 * Trials compare whether shoppers buy, from chat results, with no AI (a made-up trial and chats in the dev shop,
 * removed afterwards):
 *   - each side counts its settled shoppers and buyers; open and support chats don't count;
 *   - with 30+ shoppers a side, clearly more buying is "better", clearly less is "worse", before enough checked chats;
 *   - under 30 a side, it is too early;
 *   - fewer right answers beat selling more: a version that gets things wrong is worse.
 * Writes trial-sales.report.json.
 *
 *   pnpm --filter @harbor/db check:trial-sales
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import { type TrialSide, trialVerdict } from '@harbor/shared'
import {
  agentTrialChats,
  agentTrials,
  chatResults,
  contacts,
  conversations,
  eq,
  getAgentTrials,
  getDb,
  inShop,
  sql,
} from '../src/index.ts'

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const side = (s: Partial<TrialSide>): TrialSide => ({
  chats: 40,
  checked: 0,
  right: 0,
  handedOver: 0,
  shopping: 0,
  sold: 0,
  ...s,
})
const v = (a: Partial<TrialSide>, b: Partial<TrialSide>) => trialVerdict(side(a), side(b))
check(
  'clearly fewer right answers is worse, however it sells',
  v({ checked: 30, right: 15, shopping: 40, sold: 30 }, { checked: 30, right: 29, shopping: 40, sold: 5 }).line ===
    'Fewer right answers',
)
check(
  'fewer shoppers buying is worse before enough checked chats',
  v({ shopping: 40, sold: 4 }, { shopping: 40, sold: 20 }).verdict === 'worse',
)
check(
  'under 30 shoppers a side, it is too early',
  v({ shopping: 29, sold: 29 }, { shopping: 40, sold: 0 }).verdict === 'too_early',
)

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from inboxes limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop with an inbox in the dev database')
const AGENT = 'trial-sales-check'

await inShop(shop.id, async () => {
  const [inbox] = await db.execute<{ id: string }>(sql`select id from inboxes limit 1`).then((r) => r.rows)
  if (!inbox) throw new Error('No inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Trial sales check' }).returning({ id: contacts.id })
  const [trial] = await db
    .insert(agentTrials)
    .values({
      agentKey: AGENT,
      changes: { steps: ['Offer a size chart'] },
      before: { steps: [], handOver: [] },
      audience: { kind: 'share', share: 50 },
    })
    .returning({ id: agentTrials.id })
  if (!contact || !trial) throw new Error('Setup failed')
  /** `n` chats on one side, each with a settled (or open) result. */
  const chats = async (tried: boolean, n: number, result: 'sold' | 'lost' | 'open' | 'support') => {
    for (let i = 0; i < n; i++) {
      const [c] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: contact.id })
        .returning({ id: conversations.id })
      if (!c) throw new Error('No chat')
      await db.insert(agentTrialChats).values({ trialId: trial.id, conversationId: c.id, tried })
      const at = new Date(Date.now() - (i + 1) * 60_000)
      await db.insert(chatResults).values({
        conversationId: c.id,
        startedAt: at,
        endedAt: at,
        shopping: result !== 'support',
        result,
        trialId: trial.id,
        tried,
      })
    }
  }
  try {
    await chats(true, 20, 'sold')
    await chats(true, 12, 'lost')
    await chats(true, 3, 'open')
    await chats(false, 6, 'sold')
    await chats(false, 26, 'lost')
    await chats(false, 4, 'support')
    const running = (await getAgentTrials(db, AGENT)).running
    check(
      'each side counts settled shoppers and buyers, not open or support chats',
      running?.trial.shopping === 32 &&
        running.trial.sold === 20 &&
        running.current.shopping === 32 &&
        running.current.sold === 6,
      JSON.stringify({ trial: running?.trial, current: running?.current }),
    )
    check(
      'clearly more shoppers buying is better, before enough checked chats',
      running?.verdict === 'better' && running.verdictLine === 'More shoppers bought',
      JSON.stringify({ verdict: running?.verdict, line: running?.verdictLine }),
    )
  } finally {
    // Chats, trial chats and results go with the contact and the trial.
    await db.delete(agentTrials).where(eq(agentTrials.id, trial.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./trial-sales.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
