import type { PlaybookVersion } from '@omni/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { restoreRevision } from './revisions.ts'
import { playbooks } from './schema.ts'

/**
 * A skill's saved versions of its words (name, when, steps), newest first, each with how often the AI followed it
 * while it was the current one (its runs between that version and the next), and how those chats ended: an order
 * within a week, or handed to a person within a day. So the owner sees whether a change made it better. Versions
 * that only turned it on or off aren't listed.
 */
export async function playbookHistory(db: Db, playbookId: string): Promise<PlaybookVersion[]> {
  const { rows } = await db.execute<{
    id: string
    name: string
    trigger: string
    instructions: string
    actor: 'owner' | 'ai' | 'system'
    created_at: string
    runs: number
    bought: number
    handed_over: number
  }>(sql`
    with v as (
      select id, snapshot->>'name' as name, snapshot->>'trigger' as trigger, snapshot->>'instructions' as instructions,
        actor, created_at, lead(created_at) over (order by version) as until
      from revisions where kind = 'skill' and item_id = ${playbookId} and source <> 'delete'
        and (cardinality(changed_keys) = 0 or changed_keys && array['name', 'trigger', 'instructions'])
    )
    , runs as (
      select v.id as version, r.conversation_id, r.created_at from v join playbook_runs r on r.playbook_id = ${playbookId}
        and r.created_at >= v.created_at and (v.until is null or r.created_at < v.until)
    )
    select v.id, v.name, v.trigger, v.instructions, v.actor, v.created_at,
      (select count(*) from runs where runs.version = v.id)::int as runs,
      (select count(*) from runs where runs.version = v.id and exists (select 1 from orders o
        where o.conversation_id = runs.conversation_id and o.status <> 'cancelled'
          and o.created_at >= runs.created_at and o.created_at < runs.created_at + interval '7 days'))::int as bought,
      (select count(*) from runs where runs.version = v.id and exists (select 1 from ai_activity h
        where h.conversation_id = runs.conversation_id and h.kind = 'handed_over'
          and h.created_at >= runs.created_at and h.created_at < runs.created_at + interval '1 day'))::int as handed_over
    from v order by v.created_at desc limit 50`)
  return rows.map((r, i) => ({
    id: r.id,
    name: r.name,
    trigger: r.trigger,
    instructions: r.instructions,
    source: r.actor === 'ai' ? 'ai' : 'user',
    createdAt: new Date(r.created_at).toISOString(),
    runs: r.runs,
    bought: r.bought,
    handedOver: r.handed_over,
    current: i === 0,
  }))
}

/** Puts an earlier version back; it is saved as the newest version, so it can be undone too. */
export async function restorePlaybookVersion(db: Db, playbookId: string, versionId: string) {
  const [check] = await db
    .execute<{ item_id: string }>(sql`select item_id from revisions where id = ${versionId} and kind = 'skill'`)
    .then((r) => r.rows)
  if (check?.item_id !== playbookId) return undefined
  const restored = await restoreRevision(db, versionId, ['name', 'trigger', 'instructions'])
  if (!restored.ok) return undefined
  const [row] = await db.select().from(playbooks).where(eq(playbooks.id, playbookId))
  return row
}
