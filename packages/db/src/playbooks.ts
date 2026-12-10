import type { PlaybookVersion } from '@harbor/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { restoreRevision } from './revisions.ts'
import { playbooks } from './schema.ts'

/** Versions that changed a skill's words (name, when, steps); turning it on or off isn't a new version. */
const WORD_VERSIONS = sql`r.kind = 'skill' and r.source <> 'delete'
  and (cardinality(r.changed_keys) = 0 or r.changed_keys && array['name', 'trigger', 'instructions'])`

/**
 * Each skill's version number (how many times its words were saved) and who saved the one in use: a teammate, or
 * the AI with the teammate who approved it.
 */
export async function skillVersions(db: Db, ids?: string[]) {
  const { rows } = await db.execute<{
    item_id: string
    version: number
    actor: 'owner' | 'ai' | 'system'
    user_name: string | null
    created_at: string
  }>(sql`
    select distinct on (r.item_id) r.item_id, count(*) over (partition by r.item_id)::int as version, r.actor,
      u.name as user_name, r.created_at
    from revisions r left join users u on u.id = r.user_id
    where ${WORD_VERSIONS} ${
      ids
        ? sql`and r.item_id in (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )})`
        : sql``
    }
    order by r.item_id, r.version desc`)
  return new Map(
    rows.map((r) => [
      r.item_id,
      {
        version: r.version,
        savedBy: { name: r.user_name, ai: r.actor === 'ai', at: new Date(r.created_at).toISOString() },
      },
    ]),
  )
}

/**
 * A skill's saved versions of its words (name, when, steps), newest first, each with how often the AI followed it
 * while it was the current one (its runs between that version and the next), and how those chats ended: an order
 * within a week, or handed to a person within a day, and what the Inspector found when it checked them. So the owner
 * sees whether a change made it better. Versions that only turned it on or off aren't listed.
 */
export async function playbookHistory(db: Db, playbookId: string): Promise<PlaybookVersion[]> {
  const { rows } = await db.execute<{
    id: string
    n: number
    name: string
    trigger: string
    instructions: string
    actor: 'owner' | 'ai' | 'system'
    user_name: string | null
    reason: string | null
    created_at: string
    runs: number
    bought: number
    handed_over: number
    checked: number
    right: number
  }>(sql`
    with v as (
      select r.id, row_number() over (order by r.version)::int as n, r.snapshot->>'name' as name,
        r.snapshot->>'trigger' as trigger, r.snapshot->>'instructions' as instructions, r.actor, u.name as user_name,
        r.reason, r.created_at, lead(r.created_at) over (order by r.version) as until
      from revisions r left join users u on u.id = r.user_id
      where ${WORD_VERSIONS} and r.item_id = ${playbookId}
    )
    , runs as (
      select v.id as version, r.conversation_id, r.created_at from v join playbook_runs r on r.playbook_id = ${playbookId}
        and r.created_at >= v.created_at and (v.until is null or r.created_at < v.until)
    )
    -- The Inspector's first check of each chat after the skill ran in it; "not a problem" counts as right.
    , checks as (
      select distinct on (runs.version, c.id) runs.version, c.id, (not c.flagged or c.verdict = 'wrong') as right
      from runs join lateral (select id, flagged, verdict from chat_reviews c
        where c.conversation_id = runs.conversation_id and c.covers_until >= runs.created_at
        order by c.created_at limit 1) c on true
    )
    select v.id, v.n, v.name, v.trigger, v.instructions, v.actor, v.user_name, v.reason, v.created_at,
      (select count(*) from runs where runs.version = v.id)::int as runs,
      (select count(*) from runs where runs.version = v.id and exists (select 1 from orders o
        where o.conversation_id = runs.conversation_id and o.status <> 'cancelled'
          and o.created_at >= runs.created_at and o.created_at < runs.created_at + interval '7 days'))::int as bought,
      (select count(*) from runs where runs.version = v.id and exists (select 1 from ai_activity h
        where h.conversation_id = runs.conversation_id and h.kind = 'handed_over'
          and h.created_at >= runs.created_at and h.created_at < runs.created_at + interval '1 day'))::int as handed_over,
      (select count(*) from checks where checks.version = v.id)::int as checked,
      (select count(*) from checks where checks.version = v.id and checks.right)::int as right
    from v order by v.created_at desc limit 50`)
  return rows.map((r, i) => ({
    id: r.id,
    version: r.n,
    name: r.name,
    trigger: r.trigger,
    instructions: r.instructions,
    source: r.actor === 'ai' ? 'ai' : 'user',
    createdAt: new Date(r.created_at).toISOString(),
    runs: r.runs,
    bought: r.bought,
    handedOver: r.handed_over,
    checked: r.checked,
    right: r.right,
    by: r.actor === 'ai' ? (r.user_name ? `The AI · approved by ${r.user_name}` : 'The AI') : r.user_name,
    reason: r.reason,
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

/** The shop's skill with this name, any case; names are how owners and agents refer to skills. */
export async function skillNamed(db: Db, name: string) {
  const [row] = await db.select().from(playbooks).where(sql`lower(${playbooks.name}) = lower(${name.trim()})`)
  return row
}

/** Attaches the skill with this name to an agent, so it follows it; undefined when the shop has no such skill. */
export async function attachSkill(db: Db, agentKey: string, name: string) {
  const [skill] = await db
    .update(playbooks)
    .set({ agents: sql`array_append(array_remove(${playbooks.agents}, ${agentKey}), ${agentKey})` })
    .where(sql`lower(${playbooks.name}) = lower(${name.trim()})`)
    .returning({ id: playbooks.id, name: playbooks.name })
  return skill
}

/** Detaches a skill from an agent; the skill stays in the shop for the others. */
export async function detachSkill(db: Db, agentKey: string, name: string) {
  const [skill] = await db
    .update(playbooks)
    .set({ agents: sql`array_remove(${playbooks.agents}, ${agentKey})` })
    .where(sql`lower(${playbooks.name}) = lower(${name.trim()})`)
    .returning({ id: playbooks.id, name: playbooks.name })
  return skill
}

/** A new skill the AI wrote for one agent (the Agent Architect, or the Assistant making an agent). */
export async function addAgentSkill(db: Db, agentKey: string, skill: { name: string; when: string; steps: string }) {
  const [row] = await db
    .insert(playbooks)
    .values({ name: skill.name, trigger: skill.when, instructions: skill.steps, agents: [agentKey], source: 'ai' })
    .returning({ id: playbooks.id, name: playbooks.name })
  if (!row) throw new Error('skill insert failed')
  return row
}
