import { type Revision, type RevisionKind, revisionFieldName, type ShopChange } from '@harbor/shared'
import { and, desc, eq, getTableColumns, max, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { rebuildChunks } from './ai.ts'
import { users } from './auth-schema.ts'
import type { Db } from './index.ts'
import {
  agents,
  aiSettings,
  aiTools,
  commentRules,
  connectors,
  courierAccounts,
  knowledgeSources,
  paymentMethods,
  paymentProviders,
  playbooks,
  revisions,
  routines,
  workspaceSettings,
} from './schema.ts'
import { asActor, currentActor, requireShopId } from './tenant.ts'

/**
 * Where each kind lives and the column that names an item (the revisions trigger in migration 0145 uses the same).
 * Shop-wide settings are one row per shop, named by the shop; a courier or payment provider by its id.
 */
const PLACES: Record<RevisionKind, { table: PgTable; id: PgColumn }> = {
  routine: { table: routines, id: routines.id },
  skill: { table: playbooks, id: playbooks.id },
  knowledge: { table: knowledgeSources, id: knowledgeSources.id },
  agent: { table: agents, id: agents.key },
  ai_settings: { table: aiSettings, id: aiSettings.shopId },
  shop: { table: workspaceSettings, id: workspaceSettings.shopId },
  payment_method: { table: paymentMethods, id: paymentMethods.id },
  payment_provider: { table: paymentProviders, id: paymentProviders.provider },
  courier: { table: courierAccounts, id: courierAccounts.courier },
  tool: { table: aiTools, id: aiTools.id },
  connector: { table: connectors, id: connectors.id },
  comment_rule: { table: commentRules, id: commentRules.id },
}

const toRevision = (
  r: typeof revisions.$inferSelect & { userName: string | null },
  latest: number,
  deleted: boolean,
): Revision => ({
  id: r.id,
  kind: r.kind,
  itemId: r.itemId,
  version: r.version,
  snapshot: r.snapshot,
  changedKeys: r.changedKeys,
  source: r.source,
  actor: r.actor,
  userName: r.userName,
  agentKey: r.agentKey,
  reason: r.reason,
  restoredFrom: r.restoredFrom,
  createdAt: r.createdAt.toISOString(),
  current: !deleted && r.version === latest,
})

/** An item's saved versions, newest first. */
export async function listRevisions(db: Db, kind: RevisionKind, itemId: string, limit = 100): Promise<Revision[]> {
  const rows = await db
    .select({ revision: revisions, userName: users.name })
    .from(revisions)
    .leftJoin(users, eq(users.id, revisions.userId))
    .where(and(eq(revisions.kind, kind), eq(revisions.itemId, itemId)))
    .orderBy(desc(revisions.version))
    .limit(limit)
  const newest = rows[0]?.revision
  const deleted = newest?.source === 'delete'
  return rows.map((r) => toRevision({ ...r.revision, userName: r.userName }, newest?.version ?? 0, deleted))
}

/**
 * The snapshot's columns as the table's fields, dates as dates; columns it doesn't hold (secrets) stay as they are,
 * and so do columns outside `only` when given.
 */
function fieldsOf(table: PgTable, snapshot: Record<string, unknown>, only?: string[]) {
  const fields: Record<string, unknown> = {}
  for (const [key, column] of Object.entries(getTableColumns(table))) {
    if (!(column.name in snapshot) || (only && !only.includes(column.name))) continue
    const value = snapshot[column.name]
    fields[key] = column.dataType === 'date' && typeof value === 'string' ? new Date(value) : value
  }
  return fields
}

export type RestoreResult =
  | { ok: true; kind: RevisionKind; itemId: string; version: number; replaced: number; recreated: boolean }
  | { ok: false; error: string }

/**
 * Brings back a saved version: the item takes that version's settings again (or comes back, if it was deleted), and
 * the trigger saves that as the newest version marked restore, so a restore can be undone too. Secrets aren't in
 * versions, so the item keeps the ones it has. `replaced` is how many later versions it undoes.
 */
export async function restoreRevision(
  db: Db,
  revisionId: string,
  /** Only these columns (e.g. a skill's words, leaving it on or off as it is now). */
  only?: string[],
): Promise<RestoreResult> {
  const [revision] = await db.select().from(revisions).where(eq(revisions.id, revisionId))
  if (!revision) return { ok: false, error: 'That version is gone' }
  const place = PLACES[revision.kind]
  const [{ latest } = { latest: null }] = await db
    .select({ latest: max(revisions.version) })
    .from(revisions)
    .where(and(eq(revisions.kind, revision.kind), eq(revisions.itemId, revision.itemId)))
  const replaced = (latest ?? revision.version) - revision.version
  const [newest] = await db
    .select({ source: revisions.source })
    .from(revisions)
    .where(and(eq(revisions.kind, revision.kind), eq(revisions.itemId, revision.itemId)))
    .orderBy(desc(revisions.version))
    .limit(1)
  if (replaced === 0 && newest?.source !== 'delete') return { ok: false, error: 'That is already the version in use' }

  const fields = fieldsOf(place.table, revision.snapshot, only)
  const actor = currentActor()
  const restored = await asActor(
    { kind: actor?.kind ?? 'system', restoredFrom: revision.id, reason: `Brought back version ${revision.version}` },
    () =>
      db.transaction(async (tx) => {
        const updated = await tx
          .update(place.table)
          .set({ ...fields, ...('updatedAt' in getTableColumns(place.table) ? { updatedAt: new Date() } : {}) })
          .where(eq(place.id, revision.itemId))
          .returning()
        if (updated.length) return false
        // Deleted since: it comes back under the same id, so whatever pointed at it finds it again.
        const idKey = Object.entries(getTableColumns(place.table)).find(([, c]) => c.name === place.id.name)?.[0]
        await tx.insert(place.table).values({ ...fields, ...(idKey ? { [idKey]: revision.itemId } : {}) })
        return true
      }),
  ).catch((err: Error) => ({ error: err.message }))
  // A deleted link or file whose fetched text isn't kept, or a tool whose key is gone, can't come back on its own.
  if (typeof restored !== 'boolean')
    return { ok: false, error: `That version can't be brought back: ${restored.error}` }
  const recreated = restored

  if (revision.kind === 'knowledge') {
    const [source] = await db.select().from(knowledgeSources).where(eq(knowledgeSources.id, revision.itemId))
    if (source?.kind === 'text') await rebuildChunks(db, source.id, source.content, source.title)
  }
  return { ok: true, kind: revision.kind, itemId: revision.itemId, version: revision.version, replaced, recreated }
}

/** Shop-wide settings are named by the shop, so their history is found without knowing the id. */
export const shopItemId = () => requireShopId()

/** Kinds whose "made it" can be undone by deleting the item again (it stays in history, to bring back). */
export const UNDO_CREATE: RevisionKind[] = ['routine', 'skill', 'knowledge', 'comment_rule']

/** Deletes an item undone from the Changes page; the trigger keeps it as a delete version. */
export async function removeRevisionItem(db: Db, kind: RevisionKind, itemId: string) {
  const place = PLACES[kind]
  const actor = currentActor()
  await asActor({ kind: actor?.kind ?? 'system', reason: 'Undid making it' }, () =>
    db.delete(place.table).where(eq(place.id, itemId)),
  )
}

const ITEM_NAMES: Partial<Record<RevisionKind, string>> = { ai_settings: 'AI settings', shop: 'Shop settings' }

const itemName = (kind: RevisionKind, itemId: string, snapshot: Record<string, unknown>) =>
  ITEM_NAMES[kind] ??
  String(snapshot.name ?? snapshot.title ?? snapshot.provider ?? snapshot.courier ?? itemId).slice(0, 80)

/**
 * The shop's changes for the Changes page, newest first: saved versions of settings (not the starting ones) and
 * catalogue saves, each with who, what and why, and how to undo it if it's still the latest change to that item.
 * `actor` keeps only the AI's (with the person's own AI app) or only people's; `run` keeps what one routine run
 * changed (its routine's saves while it ran).
 */
export async function shopChanges(
  db: Db,
  {
    actor,
    before,
    limit = 50,
    run,
  }: { actor?: 'ai' | 'owner'; before?: Date; limit?: number; run?: { routineId: string; from: Date; to: Date } } = {},
): Promise<ShopChange[]> {
  const until = before ?? new Date(Date.now() + 60_000)
  const { rows: versions } = await db.execute<{
    id: string
    kind: RevisionKind
    item_id: string
    version: number
    snapshot: Record<string, unknown>
    changed_keys: string[]
    source: ShopChange['source']
    actor: ShopChange['actor']
    user_name: string | null
    agent_key: string | null
    reason: string | null
    created_at: string
    latest: boolean
  }>(sql`
    select r.id, r.kind, r.item_id, r.version, r.snapshot, r.changed_keys, r.source, r.actor, u.name as user_name,
      r.agent_key, r.reason, r.created_at,
      r.version = (select max(version) from revisions l where l.kind = r.kind and l.item_id = r.item_id) as latest
    from revisions r left join users u on u.id = r.user_id
    where r.source <> 'baseline' and r.created_at < ${until}
      ${actor ? sql`and r.actor = ${actor}` : sql``}
      ${run ? sql`and r.routine_id = ${run.routineId} and r.created_at >= ${run.from} and r.created_at <= ${run.to}` : sql``}
    order by r.created_at desc limit ${limit}`)
  // Catalogue saves aren't tied to a routine, so a run's changes are its saved versions alone.
  const { rows: batches } = run
    ? { rows: [] }
    : await db.execute<{
        batch_id: string
        created_at: string
        via: 'ask' | 'app'
        user_name: string | null
        reason: string | null
        shown: { name: string; option?: string; field: string; from: string; to: string }[]
        undone: boolean
      }>(sql`
    select c.batch_id, min(c.created_at) as created_at, min(c.via) as via, min(u.name) as user_name,
      min(c.reason) as reason, jsonb_agg(c.shown order by c.created_at) as shown, bool_or(c.undone_by is not null) as undone
    from change_log c left join users u on u.id = c.user_id
    where c.via <> 'undo' and c.kind <> 'shop_page' and c.created_at < ${until}
      ${actor === 'ai' ? sql`and c.via = 'ask'` : actor === 'owner' ? sql`and c.via = 'app'` : sql``}
    group by c.batch_id order by min(c.created_at) desc limit ${limit}`)

  const fromVersions: ShopChange[] = versions.map((r) => ({
    id: r.id,
    at: new Date(r.created_at).toISOString(),
    actor: r.actor,
    userName: r.user_name,
    agentKey: r.agent_key,
    kind: r.kind,
    itemId: r.item_id,
    item: itemName(r.kind, r.item_id, r.snapshot),
    source: r.source,
    what: [...new Set(r.changed_keys.map(revisionFieldName))],
    reason: r.reason,
    undo: r.latest && (r.source !== 'create' || UNDO_CREATE.includes(r.kind)) ? { revision: r.id } : null,
    undone: false,
  }))
  const fromCatalogue: ShopChange[] = batches.map((b) => {
    const names = [...new Set(b.shown.map((s) => s.name))]
    return {
      id: b.batch_id,
      at: new Date(b.created_at).toISOString(),
      actor: b.via === 'ask' ? 'ai' : 'owner',
      userName: b.user_name,
      agentKey: null,
      kind: 'catalogue',
      itemId: b.batch_id,
      item: names.length === 1 ? (names[0] ?? '') : `${names.length} products`,
      source: 'update',
      what: b.shown.map((s) => `${s.option ? `${s.option}: ` : ''}${s.field} ${s.from} → ${s.to}`),
      reason: b.reason,
      undo: { batch: b.batch_id },
      undone: b.undone,
    }
  })
  return [...fromVersions, ...fromCatalogue].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit)
}

/**
 * Forgets what a test or check did to settings since `since`, so it doesn't fill the shop's history: items it made
 * and deleted again, and changes it put back exactly as they were. Anything else stays.
 */
export async function forgetTemporaryItems(db: Db, since: Date) {
  await db.execute(sql`
    with touched as (
      select kind, item_id, max(version) as latest, min(version) as first from revisions
      where created_at >= ${since} group by kind, item_id
    ), gone as (
      select t.kind, t.item_id from touched t
      join revisions f on f.kind = t.kind and f.item_id = t.item_id and f.version = t.first
      join revisions l on l.kind = t.kind and l.item_id = t.item_id and l.version = t.latest
      left join revisions b on b.kind = t.kind and b.item_id = t.item_id and b.version = t.first - 1
      where (f.source = 'create' and l.source = 'delete') or (b.id is not null and b.snapshot = l.snapshot)
    )
    delete from revisions r using gone g
    where r.kind = g.kind and r.item_id = g.item_id and r.created_at >= ${since}`)
}
