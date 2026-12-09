import type {
  MarketDismissReason,
  MarketIdea,
  MarketOwnEvidence,
  MarketReport,
  MarketReportRow,
  MarketStep,
} from '@harbor/shared'
import { desc, eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { aiUsage, marketReports } from './schema.ts'

type Row = typeof marketReports.$inferSelect

/** The steps a run shows while it works, in order; a routine run skips the owner's OK. */
export function freshSteps(askFirst: boolean): MarketStep[] {
  return (['brief', 'approve', 'search', 'read', 'ours', 'write'] as const).map((key) => ({
    key,
    status: key === 'approve' && !askFirst ? 'skipped' : 'waiting',
    count: null,
    note: null,
  }))
}

export async function createMarketReport(
  db: Db,
  input: { question: string; askFirst: boolean; startedBy?: string | null; routineId?: string | null },
) {
  const [row] = await db
    .insert(marketReports)
    .values({ ...input, steps: freshSteps(input.askFirst) })
    .returning()
  if (!row) throw new Error('The report was not saved')
  return row
}

export async function getMarketReportRow(db: Db, id: string) {
  const [row] = await db.select().from(marketReports).where(eq(marketReports.id, id))
  return row
}

export async function updateMarketReport(db: Db, id: string, patch: Partial<Omit<Row, 'id' | 'shopId'>>) {
  await db
    .update(marketReports)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(marketReports.id, id))
}

/** Moves one step of a run on (live progress); in one statement so parallel steps don't overwrite each other. */
export async function setMarketStep(db: Db, id: string, key: MarketStep['key'], patch: Partial<MarketStep>) {
  await db.execute(sql`
    update market_reports set updated_at = now(), steps = (
      select jsonb_agg(case when s->>'key' = ${key} then s || ${JSON.stringify(patch)}::jsonb else s end order by n)
      from jsonb_array_elements(steps) with ordinality as e(s, n)
    ) where id = ${id}`)
}

const row = (r: Row): MarketReportRow => ({
  id: r.id,
  question: r.question,
  status: r.status,
  title: r.brief?.title ?? null,
  summary: r.summary,
  ideasOpen: r.ideas.filter((i) => i.status === 'open').length,
  findings: r.findings.length,
  createdAt: r.createdAt.toISOString(),
})

/** Newest first, for Products → Trends. */
export async function listMarketReports(db: Db): Promise<MarketReportRow[]> {
  const rows = await db.select().from(marketReports).orderBy(desc(marketReports.createdAt)).limit(50)
  return rows.map(row)
}

/** One report with what it cost: every model call of its run is recorded under the run's trace. */
export async function getMarketReport(db: Db, id: string): Promise<MarketReport | undefined> {
  const r = await getMarketReportRow(db, id)
  if (!r) return undefined
  const [cost] = await db
    .select({ usd: sql<number>`coalesce(sum(${aiUsage.costUsd}), 0)::float` })
    .from(aiUsage)
    .where(eq(aiUsage.traceId, r.traceId ?? ''))
  return {
    ...row(r),
    brief: r.brief,
    steps: r.steps,
    findingsList: r.findings,
    claims: r.claims,
    own: r.own,
    ideas: r.ideas,
    webNote: r.webNote,
    error: r.error,
    costUsd: cost?.usd ?? 0,
  }
}

/** The owner acted on an idea, dismissed it (with a reason the next run reads), or put it back. */
export async function setMarketIdea(
  db: Db,
  id: string,
  ideaId: string,
  status: MarketIdea['status'],
  reason?: MarketDismissReason,
) {
  const r = await getMarketReportRow(db, id)
  if (!r) return undefined
  const ideas = r.ideas.map((i) =>
    i.id === ideaId ? { ...i, status, dismissReason: status === 'dismissed' ? (reason ?? null) : null } : i,
  )
  await updateMarketReport(db, id, { ideas })
  return ideas
}

/** Ideas the owner dismissed lately, with why: the next run's brief reads them so it doesn't suggest them again. */
export async function dismissedIdeas(db: Db) {
  const { rows } = await db.execute<{ title: string; reason: string | null }>(sql`
    select i->>'title' as title, i->>'dismissReason' as reason
    from market_reports, jsonb_array_elements(ideas) i
    where i->>'status' = 'dismissed' and created_at > now() - interval '90 days'
    order by created_at desc limit 20`)
  return rows
}

/**
 * The shop's own evidence for a market report, counted in code: what customers asked for that the shop doesn't
 * sell (30 days), what they talked about (themes), what sold best (30 days) and what rivals list. Ids are stable
 * within the report so findings can cite them.
 */
export async function marketOwnEvidence(db: Db): Promise<MarketOwnEvidence[]> {
  const asked = await db.execute<{ query: string; times: number }>(sql`
    select lower(query) as query, count(*)::int as times from missed_searches
    where created_at > now() - interval '30 days' group by 1 order by 2 desc limit 8`)
  const themes = await db.execute<{ title: string; chats: number }>(sql`
    select title, chats from customer_themes order by created_at desc limit 5`)
  const sold = await db.execute<{ name: string; units: number }>(sql`
    select oi.product_name as name, sum(oi.quantity)::int as units
    from order_items oi join orders o on o.id = oi.order_id
    where o.status <> 'cancelled' and o.created_at > now() - interval '30 days'
    group by 1 order by 2 desc limit 6`)
  const rivals = await db.execute<{ site: string; products: number; names: string }>(sql`
    select site, jsonb_array_length(products)::int as products,
      (select string_agg(p->>'name', ', ') from (select p from jsonb_array_elements(products) p limit 6) x) as names
    from competitor_snapshots order by seen_at desc limit 4`)
  return [
    ...asked.rows.map((r, i) => ({
      id: `asked-${i + 1}`,
      kind: 'asked' as const,
      text: `Customers asked for "${r.query}", which you don't sell`,
      count: r.times,
    })),
    ...themes.rows.map((r, i) => ({
      id: `theme-${i + 1}`,
      kind: 'theme' as const,
      text: `Customers talked about: ${r.title}`,
      count: r.chats,
    })),
    ...sold.rows.map((r, i) => ({
      id: `sales-${i + 1}`,
      kind: 'sales' as const,
      text: `${r.name} sold ${r.units} in 30 days`,
      count: r.units,
    })),
    ...rivals.rows.map((r, i) => ({
      id: `rival-${i + 1}`,
      kind: 'rival' as const,
      text: `${new URL(r.site).hostname} lists ${r.products} products${r.names ? `, e.g. ${r.names}` : ''}`,
      count: r.products,
    })),
  ]
}
