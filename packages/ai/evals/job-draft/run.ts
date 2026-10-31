/**
 * Job draft eval: does "Describe it" on the New Autopilot job page turn an owner's words into the right schedule,
 * tools and "tell me" choice, and spot when they really describe reacting to an event? Real model calls; nothing
 * is saved.
 *
 *   pnpm --filter @omni/ai eval:job-draft
 */
import { getDb, getWorkspace, inShop, sql } from '@omni/db'
import { draftJob, type JobDraft } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

type Case = { id: string; text: string; check: (d: JobDraft) => string | null }

// Tomorrow on the shop's clock, set once the shop is known.
let tomorrow = ''

const CASES: Case[] = [
  {
    id: 'daily-morning',
    text: 'Every morning at 8, tell me which products are almost out of stock',
    check: (d) => (d.when !== 'daily' ? `when ${d.when}` : d.time !== '08:00' ? `time ${d.time}` : null),
  },
  {
    id: 'weekly-friday',
    text: 'Every Friday at 6pm, tell me what sold slowly this week',
    check: (d) =>
      d.when !== 'weekly'
        ? `when ${d.when}`
        : d.time !== '18:00'
          ? `time ${d.time}`
          : !d.days.includes(5)
            ? `days ${d.days}`
            : null,
  },
  {
    id: 'check-in',
    text: 'Keep an eye on waiting chats every 2 hours and only tell me if something is stuck',
    check: (d) =>
      d.when !== 'hourly'
        ? `when ${d.when}`
        : d.hours !== 2
          ? `hours ${d.hours}`
          : d.notify !== 'needed'
            ? `notify ${d.notify}`
            : null,
  },
  {
    id: 'files',
    text: 'Every Monday make me an Excel of last week’s orders for my accountant',
    check: (d) =>
      !d.toolsets.includes('files') ? `toolsets ${d.toolsets}` : d.when !== 'weekly' ? `when ${d.when}` : null,
  },
  {
    id: 'every-time',
    text: 'Daily at 9pm send me a sales summary, every time even if it was quiet',
    check: (d) => (d.notify !== 'always' ? `notify ${d.notify}` : d.time !== '21:00' ? `time ${d.time}` : null),
  },
  {
    id: 'is-event',
    text: 'When an order is cancelled, tell me why if the chat says',
    check: (d) => (!d.isEvent ? 'missed that it is an event' : null),
  },
  {
    id: 'once-tomorrow',
    text: 'Remind me tomorrow at 10am to call the fabric supplier',
    check: (d) => {
      return d.when !== 'once'
        ? `when ${d.when}`
        : d.time !== '10:00'
          ? `time ${d.time}`
          : d.date !== tomorrow
            ? `date ${d.date}`
            : null
    },
  },
  {
    id: 'runbook-shape',
    text: 'Each morning check unpaid cash on delivery orders older than 3 days',
    check: (d) =>
      !/goal/i.test(d.instructions) || !/report/i.test(d.instructions) ? 'runbook lacks Goal/Report' : null,
  },
]

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  console.log('# Job draft eval\n')
  const { timezone } = await getWorkspace(db)
  tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'short' }).format(
    new Date(Date.now() + 86_400_000),
  )
  let passed = 0
  for (const c of CASES) {
    const started = Date.now()
    let problem: string | null
    try {
      problem = c.check(await draftJob(c.text))
    } catch (err) {
      problem = `failed: ${err instanceof Error ? err.message : err}`
    }
    if (!problem) passed++
    console.log(
      `${problem ? 'FAIL' : 'PASS'}  ${c.id.padEnd(16)} ${((Date.now() - started) / 1000).toFixed(1)} s${problem ? `\n        ${problem}` : ''}`,
    )
  }
  recordEval('job-draft', 'autopilot job drafts', passed, CASES.length)
  console.log(`\n${passed}/${CASES.length} passed`)
})
process.exit(0)
