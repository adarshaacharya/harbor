import { writeFileSync } from 'node:fs'
import {
  and,
  citeRule,
  endsAtFor,
  endsOnOf,
  eq,
  getDb,
  gte,
  inArray,
  inShop,
  knowledgeForPrompt,
  knowledgeSources,
  or,
  playbooks,
  rebuildChunks,
  revisions,
  searchKnowledge,
  sql,
  workspaceSettings,
} from '@harbor/db'
import { log } from '@harbor/log'
import { playbookList } from '../src/playbooks.ts'

/**
 * End dates on knowledge and skills, in the dev shop with made-up entries (removed afterwards) and no AI: an ended
 * entry is neither searched nor put in the prompt while one that ends later is; an ended skill isn't loaded or cited
 * while one that ends later is; an entry with no end stays; and the "until" day is read in the shop's timezone (in
 * Kathmandu, "until 5 Dec" ends at 00:00 on 6 Dec there, which is 18:15 UTC on 5 Dec). Writes end-dates.report.json.
 *
 *   pnpm --filter @harbor/ai check:end-dates
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')
const run = Date.now().toString().slice(-6)
const HOUR = 3_600_000

await inShop(shop.id, async () => {
  const [{ timezone: before } = { timezone: 'UTC' }] = await db
    .select({ timezone: workspaceSettings.timezone })
    .from(workspaceSettings)
  const started = new Date()
  const word = (w: string) => `Endcheck${w}${run}`
  const entries = [
    {
      title: `Ended sale ${run}`,
      content: `${word('Ended')} Dashain sale 20% off.`,
      endsAt: new Date(Date.now() - HOUR),
    },
    {
      title: `Later sale ${run}`,
      content: `${word('Later')} Tihar sale 10% off.`,
      endsAt: new Date(Date.now() + HOUR),
    },
    { title: `Always ${run}`, content: `${word('Always')} We deliver everywhere.`, endsAt: null },
  ]
  const made = await db
    .insert(knowledgeSources)
    .values(entries.map((e) => ({ kind: 'text' as const, ...e })))
    .returning()
  const skills = await db
    .insert(playbooks)
    .values([
      {
        name: `Ended rule ${run}`,
        trigger: 'Delivery questions',
        instructions: `Offer free delivery ${word('Rule')} in the valley.`,
        endsAt: new Date(Date.now() - HOUR),
      },
      {
        name: `Later rule ${run}`,
        trigger: 'Delivery questions',
        instructions: `Offer gift wrap ${word('Wrap')} on every order.`,
        endsAt: new Date(Date.now() + HOUR),
      },
    ])
    .returning({ id: playbooks.id, name: playbooks.name })
  try {
    for (const row of made) await rebuildChunks(db, row.id, row.content, row.title)

    const found = async (w: string) => (await searchKnowledge(db, word(w))).some((h) => h.content.includes(word(w)))
    check('an ended entry is not found by search', !(await found('Ended')))
    check('an entry that ends later is found by search', await found('Later'))
    check('an entry with no end is found by search', await found('Always'))

    const prompt = await knowledgeForPrompt(db)
    const told = (title: string) => Boolean(prompt.inline?.includes(title) || prompt.titles.includes(title))
    check('an ended entry is left out of the prompt', !told(`Ended sale ${run}`))
    check('an entry that ends later is in the prompt', told(`Later sale ${run}`))

    const loaded = (await playbookList(db)).map((p) => p.name)
    check('an ended skill is not loaded', !loaded.includes(`Ended rule ${run}`))
    check('a skill that ends later is loaded', loaded.includes(`Later rule ${run}`))
    check(
      'an ended skill is not cited on an ask',
      (await citeRule(db, `Offer free delivery ${word('Rule')} in the valley`)) === undefined,
    )
    check(
      'a skill that ends later is cited',
      (await citeRule(db, `Offer gift wrap ${word('Wrap')} on every order`))?.skill === `Later rule ${run}`,
    )

    // The "until" day is the shop's: Kathmandu is UTC+5:45.
    await db.update(workspaceSettings).set({ timezone: 'Asia/Kathmandu' })
    const ends = await endsAtFor(db, '2026-12-05')
    check(
      '“until 5 Dec” in Kathmandu ends at midnight there (18:15 UTC on 5 Dec)',
      ends?.toISOString() === '2026-12-05T18:15:00.000Z',
      ends?.toISOString(),
    )
    check(
      'the end reads back as the same day in the shop’s timezone',
      endsOnOf(ends, 'Asia/Kathmandu').endsOn === '2026-12-05',
      JSON.stringify(endsOnOf(ends, 'Asia/Kathmandu')),
    )
    const late = new Date('2026-12-05T19:00:00Z')
    check(
      '19:00 UTC on 5 Dec is already 6 Dec in Kathmandu: days are read in the shop’s timezone',
      endsOnOf(late, 'Asia/Kathmandu').endsOn === '2026-12-06' && endsOnOf(late, 'UTC').endsOn === '2026-12-05',
    )

    // Today in Kathmandu as the last day: in force until midnight there; yesterday as the last day: ended.
    const day = (offset: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(
        new Date(Date.now() + offset * 86_400_000),
      )
    const [todayEntry, yesterdayEntry] = made as [(typeof made)[0], (typeof made)[0]]
    await db
      .update(knowledgeSources)
      .set({ endsAt: await endsAtFor(db, day(0)) })
      .where(eq(knowledgeSources.id, todayEntry.id))
    await db
      .update(knowledgeSources)
      .set({ endsAt: await endsAtFor(db, day(-1)) })
      .where(eq(knowledgeSources.id, yesterdayEntry.id))
    check('an entry until today (shop’s day) is still found', await found('Ended'))
    check('an entry until yesterday (shop’s day) is not found', !(await found('Later')))
    const [todayRow] = await db.select().from(knowledgeSources).where(eq(knowledgeSources.id, todayEntry.id))
    check(
      'an entry until today shows as not ended, with today as its day',
      todayRow !== undefined &&
        !endsOnOf(todayRow.endsAt, 'Asia/Kathmandu').ended &&
        endsOnOf(todayRow.endsAt, 'Asia/Kathmandu').endsOn === day(0),
    )
  } finally {
    await db.update(workspaceSettings).set({ timezone: before })
    const ids = [...made.map((m) => m.id), ...skills.map((s) => s.id)]
    await db.delete(knowledgeSources).where(
      inArray(
        knowledgeSources.id,
        made.map((m) => m.id),
      ),
    )
    await db.delete(playbooks).where(
      inArray(
        playbooks.id,
        skills.map((s) => s.id),
      ),
    )
    // The versions these made, and the shop's timezone change and its undo.
    await db
      .delete(revisions)
      .where(
        or(
          inArray(revisions.itemId, ids),
          and(
            eq(revisions.kind, 'shop'),
            gte(revisions.createdAt, started),
            sql`${revisions.changedKeys} = '{timezone}'`,
          ),
        ),
      )
      .catch((err) => log.warn('[end-dates] versions not removed:', err))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./end-dates.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
