/**
 * Checks skill history on the dev data: an edit keeps a new version, a save that changes nothing keeps none, and a
 * restore brings old words back as the newest version. The skill is put back as it was afterwards.
 *
 *   pnpm --filter @omni/db check:skill-history
 */

import { log } from '@omni/log'
import { eq, getDb, inShop, playbookHistory, playbooks, restorePlaybookVersion, sql } from '../src/index.ts'

const db = getDb()
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

log.info('# Skill history checks\n')
const { rows } = await db.execute<{ shop_id: string; id: string }>(sql`select shop_id, id from playbooks limit 1`)
const row = rows[0]
if (!row) {
  log.info('No skills in the dev data: nothing to check with.')
  process.exit(0)
}
await inShop(row.shop_id, async () => {
  const [original] = await db.select().from(playbooks).where(eq(playbooks.id, row.id))
  if (!original) return
  try {
    const before = await playbookHistory(db, row.id)
    await db
      .update(playbooks)
      .set({ instructions: `${original.instructions}\n(check edit)` })
      .where(eq(playbooks.id, row.id))
    const edited = await playbookHistory(db, row.id)
    check('an edit keeps a new version', edited.length === before.length + 1 && edited[0]?.current === true)
    await db.update(playbooks).set({ enabled: original.enabled }).where(eq(playbooks.id, row.id))
    check('a save that changes no words keeps none', (await playbookHistory(db, row.id)).length === edited.length)
    const older = edited[1]
    if (older) {
      await restorePlaybookVersion(db, row.id, older.id)
      const [now] = await db.select().from(playbooks).where(eq(playbooks.id, row.id))
      const after = await playbookHistory(db, row.id)
      check('restore puts the old words back', now?.instructions === older.instructions)
      check(
        'the restore is the newest version, so it can be undone',
        after[0]?.instructions === older.instructions && after.length === edited.length + 1,
      )
    }
    check(
      'another skill’s version can’t be restored here',
      (await restorePlaybookVersion(db, '00000000-0000-0000-0000-000000000000', edited[0]?.id ?? '')) === undefined,
    )
  } finally {
    await db
      .update(playbooks)
      .set({ name: original.name, trigger: original.trigger, instructions: original.instructions })
      .where(eq(playbooks.id, row.id))
    // The checks' own versions are noise in the owner's history.
    await db.execute(sql`delete from playbook_versions where playbook_id = ${row.id} and created_at > now() - interval '1 minute'
      and id <> (select id from playbook_versions where playbook_id = ${row.id} order by created_at desc limit 1)`)
  }
})
log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
