import type { PlaybookVersion } from '@omni/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { playbooks, playbookVersions } from './schema.ts'

/**
 * A skill's saved versions, newest first, each with how often the AI followed it while it was the current one
 * (its runs between that version and the next), so the owner sees which version answered chats.
 */
export async function playbookHistory(db: Db, playbookId: string): Promise<PlaybookVersion[]> {
  const { rows } = await db.execute<{
    id: string
    name: string
    trigger: string
    instructions: string
    source: 'user' | 'ai'
    created_at: string
    runs: number
  }>(sql`
    with v as (
      select id, name, trigger, instructions, source, created_at,
        lead(created_at) over (order by created_at) as until
      from playbook_versions where playbook_id = ${playbookId}
    )
    select v.id, v.name, v.trigger, v.instructions, v.source, v.created_at,
      (select count(*) from playbook_runs r where r.playbook_id = ${playbookId}
        and r.created_at >= v.created_at and (v.until is null or r.created_at < v.until))::int as runs
    from v order by v.created_at desc limit 50`)
  return rows.map((r, i) => ({
    id: r.id,
    name: r.name,
    trigger: r.trigger,
    instructions: r.instructions,
    source: r.source,
    createdAt: new Date(r.created_at).toISOString(),
    runs: r.runs,
    current: i === 0,
  }))
}

/** Puts an earlier version's words back; the database keeps that as the newest version, so it can be undone too. */
export async function restorePlaybookVersion(db: Db, playbookId: string, versionId: string) {
  const [version] = await db.select().from(playbookVersions).where(eq(playbookVersions.id, versionId))
  if (!version || version.playbookId !== playbookId) return undefined
  const [row] = await db
    .update(playbooks)
    .set({ name: version.name, trigger: version.trigger, instructions: version.instructions, updatedAt: new Date() })
    .where(eq(playbooks.id, playbookId))
    .returning()
  return row
}
