import type { Revision, RevisionKind } from '@omni/shared'
import { and, desc, eq, getTableColumns, max } from 'drizzle-orm'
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
