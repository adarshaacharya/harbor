import { AnalystQueryError, analystSchema, type Db, getDb, runAnalystQuery } from '@harbor/db'
import { createTool } from '@mastra/core/tools'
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
  outputSchema: z.union([
    z.object({ ok: z.literal(true), rows: z.array(z.record(z.string(), z.unknown())), truncated: z.boolean() }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
  outputValidation: 'warn',
  execute: async ({ sql }) => {
    try {
      return { ok: true as const, ...(await runAnalystQuery(getDb(), sql)) }
    } catch (err) {
      if (err instanceof AnalystQueryError) return { ok: false as const, error: err.message }
      throw err
    }
  },
  // The model sees at most MODEL_ROWS rows (and is told when there are more); the app keeps the full result. Every
  // later step resends what the model saw, so a 2000-row result would cost on each one.
  toModelOutput: (output) => {
    const result = output as QueryResult
    if (!result.ok || result.rows.length <= MODEL_ROWS) return { type: 'json', value: result as never }
    return {
      type: 'json',
      value: {
        ...result,
        rows: result.rows.slice(0, MODEL_ROWS),
        note: `Only the first ${MODEL_ROWS} of ${result.rows.length} rows are shown. Total or group in the SQL instead, or copy the data into the sandbox for a full list.`,
      } as never,
    }
  },
})

const MODEL_ROWS = 200
type QueryResult = { ok: true; rows: unknown[]; truncated: boolean } | { ok: false; error: string }
