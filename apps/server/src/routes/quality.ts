import { zValidator } from '@hono/zod-validator'
import { recordFeedback } from '@omni/ai'
import { and, chatReviews, type Db, desc, eq, gt, isNotNull, lte, messages, sql } from '@omni/db'
import { type ChatIssueKind, type ChatReview, type QualitySummary, reviewVerdictBody } from '@omni/shared'
import { Hono } from 'hono'
import type { AuthEnv } from '../auth.ts'

const WEEK_MS = 7 * 24 * 60 * 60_000

/** Quality checks of chats the AI handled: the AI page's weekly card, a chat's latest check, and marking it. */
export function qualityRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/summary', async (c) => {
    const since = new Date(Date.now() - WEEK_MS)
    // Rows with no signals are chats too short to check; they don't count as checked.
    const [totals] = await db
      .select({
        checked: sql<number>`count(*)::int`,
        flagged: sql<number>`(count(*) filter (where ${chatReviews.flagged}))::int`,
        open: sql<number>`(count(*) filter (where ${chatReviews.flagged} and ${chatReviews.verdict} is null))::int`,
      })
      .from(chatReviews)
      .where(and(gt(chatReviews.createdAt, since), sql`${chatReviews.signals} <> '{}'::jsonb`))
    const kinds = await db.execute<{ kind: ChatIssueKind; count: number }>(sql`
      select i->>'kind' as kind, count(*)::int as count
      from chat_reviews r, jsonb_array_elements(r.issues) i
      where r.created_at > ${since} and r.flagged and coalesce(r.verdict, '') <> 'wrong'
      group by 1 order by 2 desc limit 3`)
    return c.json({
      checked: totals?.checked ?? 0,
      flagged: totals?.flagged ?? 0,
      open: totals?.open ?? 0,
      topIssues: kinds.rows,
    } satisfies QualitySummary)
  })

  app.get('/conversations/:id', async (c) => {
    const [row] = await db
      .select()
      .from(chatReviews)
      .where(and(eq(chatReviews.conversationId, c.req.param('id')), sql`${chatReviews.signals} <> '{}'::jsonb`))
      .orderBy(desc(chatReviews.createdAt))
      .limit(1)
    if (!row) return c.json(null)
    return c.json({
      id: row.id,
      flagged: row.flagged,
      score: row.score,
      summary: row.summary,
      issues: row.issues,
      verdict: row.verdict ?? null,
      createdAt: row.createdAt.toISOString(),
    } satisfies ChatReview)
  })

  // "Done" clears it from Needs a look; "Not a problem" also teaches the reviewer not to flag the same thing.
  app.post('/:id/verdict', zValidator('json', reviewVerdictBody), async (c) => {
    if (!c.get('ability').can('update', 'Conversation')) return c.json({ error: 'Not allowed' }, 403)
    const { verdict } = c.req.valid('json')
    const [row] = await db
      .update(chatReviews)
      .set({ verdict, verdictBy: c.get('user').id })
      .where(eq(chatReviews.id, c.req.param('id')))
      .returning({ conversationId: chatReviews.conversationId, at: chatReviews.createdAt })
    if (!row) return c.json({ error: 'Not found' }, 404)
    // The verdict as feedback on the AI's last reply before the review: a real problem 0, a false alarm 1.
    const [reply] = await db
      .select({ traceId: messages.aiTraceId })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, row.conversationId),
          eq(messages.senderType, 'ai'),
          isNotNull(messages.aiTraceId),
          lte(messages.createdAt, row.at),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1)
    void recordFeedback({
      traceId: reply?.traceId,
      type: 'review',
      value: verdict === 'wrong' ? 1 : 0,
      comment: verdict === 'wrong' ? 'Flagged, but not a problem' : 'Flagged, and a real problem',
    })
    return c.json({ ok: true })
  })

  return app
}
