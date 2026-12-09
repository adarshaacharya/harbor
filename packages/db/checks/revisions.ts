/**
 * Saved versions (revisions) on made-up dev-shop items, removed afterwards, with no AI: a save by the owner and one
 * by the AI each keep a version saying who and why; a save that changes nothing keeps none; restoring an old version
 * brings it back as the newest, marked restore; a deleted routine comes back under its id; a secret never reaches a
 * version and changing only a secret keeps none; five saves at once get five numbers; another shop sees none of it;
 * skill history and restore read from the same versions; the Changes page lists the AI's change with why; and a
 * check's own made-and-deleted item leaves no history. Writes what it saw to revisions.report.json.
 *
 *   pnpm --filter @harbor/db check:revisions
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import {
  aiTools,
  and,
  asActor,
  eq,
  forgetTemporaryItems,
  getDb,
  inArray,
  inShop,
  listRevisions,
  playbookHistory,
  playbooks,
  restorePlaybookVersion,
  restoreRevision,
  revisions,
  routines,
  shopChanges,
  sql,
} from '../src/index.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string; user_id: string }>(
  sql`select m.organization_id as id, m.user_id from members m join ai_settings a on a.shop_id = m.organization_id limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop with a member in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const owner = { kind: 'owner' as const, userId: shop.user_id }

const made: { routine?: string; skill?: string; tool?: string } = {}
await inShop(shop.id, async () => {
  try {
    // A routine: owner makes it, the AI changes it, a save changes nothing.
    const [routine] = await asActor(owner, () =>
      db
        .insert(routines)
        .values({ name: 'Revisions check', instructions: 'First words', trigger: { type: 'daily', time: '08:00' } })
        .returning(),
    )
    if (!routine) throw new Error('No routine')
    made.routine = routine.id
    await asActor({ kind: 'ai', agentKey: 'assistant', reason: 'Send it at 9 instead' }, () =>
      db
        .update(routines)
        .set({ trigger: { type: 'daily', time: '09:00' } })
        .where(eq(routines.id, routine.id)),
    )
    await asActor(owner, () => db.update(routines).set({ name: routine.name }).where(eq(routines.id, routine.id)))
    let history = await listRevisions(db, 'routine', routine.id)
    const [aiEdit, created] = history
    check(
      'the owner’s save keeps a version saying it was theirs',
      created?.source === 'create' && created.actor === 'owner' && created.userName !== null,
      JSON.stringify(created),
    )
    check(
      'the AI’s change keeps a version with what changed and why',
      aiEdit?.actor === 'ai' &&
        aiEdit.agentKey === 'assistant' &&
        aiEdit.reason === 'Send it at 9 instead' &&
        aiEdit.changedKeys.join() === 'trigger',
      JSON.stringify(aiEdit),
    )
    check('a save that changes nothing keeps no version', history.length === 2, `${history.length} versions`)

    // Restore the first version: the 8:00 time comes back, as a new version marked restore.
    const restored = await asActor(owner, () => restoreRevision(db, created?.id ?? ''))
    const [now] = await db.select().from(routines).where(eq(routines.id, routine.id))
    history = await listRevisions(db, 'routine', routine.id)
    check(
      'restoring an old version brings it back as the newest, marked restore',
      restored.ok &&
        restored.replaced === 1 &&
        (now?.trigger as { time?: string } | undefined)?.time === '08:00' &&
        history[0]?.source === 'restore' &&
        history[0].restoredFrom === created?.id &&
        history[0].actor === 'owner',
      JSON.stringify({ restored, top: history[0] }),
    )

    // Delete it, then bring it back under the same id.
    await asActor(owner, () => db.delete(routines).where(eq(routines.id, routine.id)))
    history = await listRevisions(db, 'routine', routine.id)
    check(
      'deleting keeps its last settings, and nothing is current',
      history[0]?.source === 'delete' && history.every((h) => !h.current),
    )
    const back = await asActor(owner, () => restoreRevision(db, history[1]?.id ?? ''))
    const [again] = await db.select().from(routines).where(eq(routines.id, routine.id))
    check(
      'a deleted routine comes back under its id',
      back.ok && back.recreated && again?.name === 'Revisions check',
      JSON.stringify(back),
    )

    // Five saves at once each get their own number.
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        asActor(owner, () =>
          db
            .update(routines)
            .set({ instructions: `Words ${n}` })
            .where(eq(routines.id, routine.id)),
        ),
      ),
    )
    const numbers = (await listRevisions(db, 'routine', routine.id)).map((h) => h.version)
    check(
      'saves at the same time get their own numbers',
      new Set(numbers).size === numbers.length && numbers[0] === numbers.length,
      numbers.join(','),
    )

    // A tool's key: never kept, and changing only the key keeps no version.
    const [tool] = await asActor(owner, () =>
      db
        .insert(aiTools)
        .values({
          name: 'Revisions check',
          description: 'Check',
          url: 'https://example.com',
          secretEncrypted: 'SECRET',
        })
        .returning(),
    )
    if (!tool) throw new Error('No tool')
    made.tool = tool.id
    await asActor(owner, () => db.update(aiTools).set({ secretEncrypted: 'SECRET-2' }).where(eq(aiTools.id, tool.id)))
    const toolHistory = await listRevisions(db, 'tool', tool.id)
    check(
      'a secret never reaches a version, and changing only it keeps none',
      toolHistory.length === 1 && !JSON.stringify(toolHistory).includes('SECRET'),
      JSON.stringify(toolHistory),
    )

    // Skill history and restore read the same versions.
    const [skill] = await asActor(owner, () =>
      db.insert(playbooks).values({ name: 'Revisions check', trigger: 'Never', instructions: 'Old steps' }).returning(),
    )
    if (!skill) throw new Error('No skill')
    made.skill = skill.id
    await asActor({ kind: 'ai', agentKey: 'learning' }, () =>
      db.update(playbooks).set({ instructions: 'New steps' }).where(eq(playbooks.id, skill.id)),
    )
    await asActor(owner, () => db.update(playbooks).set({ enabled: false }).where(eq(playbooks.id, skill.id)))
    const skillHistory = await playbookHistory(db, skill.id)
    check(
      'skill history lists word changes only, the AI’s as learned',
      skillHistory.length === 2 && skillHistory[0]?.source === 'ai' && skillHistory[1]?.source === 'user',
      JSON.stringify(skillHistory.map((v) => [v.source, v.instructions])),
    )
    const row = await asActor(owner, () => restorePlaybookVersion(db, skill.id, skillHistory[1]?.id ?? ''))
    check(
      'restoring a skill version puts its words back and keeps it off',
      row?.instructions === 'Old steps' && row.enabled === false,
    )

    // The Changes page lists the AI's change with its reason, and only the AI's when asked.
    const aiOnly = await shopChanges(db, { actor: 'ai' })
    const line = aiOnly.find((c) => c.itemId === routine.id && c.reason === 'Send it at 9 instead')
    check(
      'the Changes page lists the AI’s change with why, and only the AI’s when asked',
      Boolean(line) && aiOnly.every((c) => c.actor === 'ai') && line?.what.join() === 'When',
      JSON.stringify(line),
    )

    // A check's own made-and-deleted item leaves no history.
    const since = new Date()
    const [temp] = await db
      .insert(playbooks)
      .values({ name: 'Revisions check temp', trigger: 'Never', instructions: 'Temp' })
      .returning({ id: playbooks.id })
    if (temp) await db.delete(playbooks).where(eq(playbooks.id, temp.id))
    await forgetTemporaryItems(db, since)
    check(
      'an item made and deleted by a test leaves no history',
      (await listRevisions(db, 'skill', temp?.id ?? '')).length === 0,
    )
  } finally {
    const ids = Object.values(made).filter((id): id is string => Boolean(id))
    if (made.routine) await db.delete(routines).where(eq(routines.id, made.routine))
    if (made.tool) await db.delete(aiTools).where(eq(aiTools.id, made.tool))
    if (made.skill) await db.delete(playbooks).where(eq(playbooks.id, made.skill))
    if (ids.length) await db.delete(revisions).where(inArray(revisions.itemId, ids))
  }
})

// Another shop sees none of this shop's versions.
const { rows: others } = await db.execute<{ id: string }>(
  sql`select id from organizations where id <> ${shop.id} limit 1`,
)
const otherShop = others[0]?.id ?? 'no-such-shop'
const seen = await inShop(otherShop, () =>
  db
    .select({ id: revisions.id })
    .from(revisions)
    .where(and(eq(revisions.shopId, shop.id))),
)
check('another shop sees none of its versions', seen.length === 0, `${seen.length} rows`)

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./revisions.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
