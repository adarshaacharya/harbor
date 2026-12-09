import { sql } from 'drizzle-orm'
import type { Db } from './index.ts'

/** Rows the owner assistant's SQL tool returns at most. */
export const ANALYST_MAX_ROWS = 2000

export class AnalystQueryError extends Error {}

/**
 * Runs one read-only query for the owner assistant. The database is the guard, not text checks: the query runs
 * as harbor_analyst (SELECT on business tables only, no logins or secret columns, see migration 0047), in a
 * read-only transaction, limited by row-level security to the current shop, with a 5 second timeout and a row
 * cap. Must run inside inShop().
 */
export async function runAnalystQuery(db: Db, query: string, maxRows = ANALYST_MAX_ROWS) {
  const body = query.trim().replace(/;+\s*$/, '')
  // One statement only; the wrapper below would also reject a second one.
  if (!body || body.includes(';')) throw new AnalystQueryError('Send exactly one SELECT query, without semicolons.')
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`)
    await tx.execute(sql`set local statement_timeout = '5s'`)
    await tx.execute(sql`set local role harbor_analyst`)
    try {
      const { rows } = await tx.execute(sql.raw(`select * from (\n${body}\n) as q limit ${maxRows + 1}`))
      return { rows: rows.slice(0, maxRows), truncated: rows.length > maxRows }
    } catch (err) {
      const e = err as { message?: string; cause?: { message?: string } }
      throw new AnalystQueryError(e.cause?.message ?? e.message ?? 'The query failed')
    }
  })
}

let schemaCache: { text: string; at: number } | undefined
const SCHEMA_CACHE_MS = 10 * 60_000

/**
 * The tables and columns harbor_analyst may read, with the comments the migrations put on them: the SQL tool's
 * description of the data, read from the database so it always matches what can be queried.
 */
export async function analystSchema(db: Db) {
  if (schemaCache && Date.now() - schemaCache.at < SCHEMA_CACHE_MS) return schemaCache.text
  const { rows } = await db.execute<{ table: string; table_note: string | null; columns: string }>(sql`
    select c.relname as "table", obj_description(c.oid, 'pg_class') as table_note,
      string_agg(a.attname || coalesce(' (' || col_description(c.oid, a.attnum) || ')', ''), ', ' order by a.attnum) as columns
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relkind = 'r' and has_column_privilege('harbor_analyst', c.oid, a.attnum, 'SELECT')
      and a.attname not in ('shop_id', 'embedding')
    group by c.oid, c.relname order by c.relname`)
  const text = rows
    .map((r) => `- ${r.table}${r.table_note ? `: ${r.table_note}` : ''}\n  columns: ${r.columns}`)
    .join('\n')
  schemaCache = { text, at: Date.now() }
  return text
}
