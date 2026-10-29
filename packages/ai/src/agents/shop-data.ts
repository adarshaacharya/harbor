import { createTool } from '@mastra/core/tools'
import { AnalystQueryError, analystSchema, type Db, getDb, runAnalystQuery } from '@omni/db'
import { z } from 'zod'

/** What the SQL tool can read, from the database's own table and column comments (see migration 0048). */
export async function shopDataGuide(db: Db, timezone: string) {
  return [
    `Shop data for query-shop-data: Postgres, read-only, already limited to this shop. Times are timestamptz; for the shop's days use AT TIME ZONE '${timezone}'.`,
    await analystSchema(db),
  ].join('\n')
}

export const queryShopData = createTool({
  id: 'query-shop-data',
  description:
    'Answer a question about the shop with one read-only SQL SELECT over its data, so totals, counts, groupings ' +
    'and comparisons are exact. Up to 2000 rows come back. The tables and what they mean are in your instructions.',
  inputSchema: z.object({
    sql: z.string().min(8).max(4000).describe('One Postgres SELECT (or WITH … SELECT), no semicolon'),
  }),
  execute: async ({ sql }) => {
    try {
      return { ok: true as const, ...(await runAnalystQuery(getDb(), sql)) }
    } catch (err) {
      if (err instanceof AnalystQueryError) return { ok: false as const, error: err.message }
      throw err
    }
  },
})
