import { recordFeedback } from '@harbor/ai'
import {
  and,
  chatReviews,
  type Db,
  desc,
  dismissedFixes,
  eq,
  getAgents,
  gt,
  isNotNull,
  lte,
  messages,
  sql,
} from '@harbor/db'
import {
  type ChatIssueKind,
  type ChatReview,
  type ChatReviewIssue,
  type InspectorFixes,
  type InspectorReport,
  type QualitySummary,
  reviewVerdictBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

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

  // The Inspector page: how the AI did over the last 7 or 30 days, and the flagged chats, waiting ones first.
  app.get(
    '/inspector',
    zValidator(
      'query',
      z.object({
        days: z.coerce
          .number()
          .int()
          .refine((d) => d === 7 || d === 30)
          .default(7),
        /** One skill's page: only chats where the AI followed it before the check. */
        skill: z.uuid().optional(),
      }),
    ),
    async (c) => {
      const { days, skill } = c.req.valid('query')
      const since = new Date(Date.now() - days * 24 * 60 * 60_000)
      const followed = skill
        ? sql`and exists (select 1 from playbook_runs pr where pr.playbook_id = ${skill}
            and pr.conversation_id = chat_reviews.conversation_id and pr.created_at <= chat_reviews.covers_until)`
        : sql``
      // A chat counts as right unless it was flagged and a teammate didn't call it "not a problem".
      const checkedChats = sql`(select * from chat_reviews where created_at > ${since} and signals <> '{}'::jsonb ${followed})`
      const bad = sql`(r.flagged and coalesce(r.verdict, '') <> 'wrong')`
      const [totals, agentsRows, skillRows, themeRows, flagRows, agents] = await Promise.all([
        db.execute<{ checked: number; bad: number; open: number; fixed: number }>(sql`
        select count(*)::int as checked, (count(*) filter (where ${bad}))::int as bad,
          (count(*) filter (where r.flagged and r.verdict is null))::int as open,
          (count(*) filter (where r.flagged and r.verdict = 'done'))::int as fixed
        from ${checkedChats} r`),
        db.execute<{ key: string; checked: number; bad: number }>(sql`
        select coalesce((select m.agent_key from messages m where m.conversation_id = r.conversation_id
            and m.sender_type = 'ai' and m.created_at <= r.covers_until order by m.created_at desc limit 1), 'sales') as key,
          count(*)::int as checked, (count(*) filter (where ${bad}))::int as bad
        from ${checkedChats} r group by 1 order by 2 desc`),
        db.execute<{ id: string; name: string; chats: number; bad: number }>(sql`
        select p.id, p.name, count(distinct r.id)::int as chats, (count(distinct r.id) filter (where ${bad}))::int as bad
        from ${checkedChats} r
        join playbook_runs pr on pr.conversation_id = r.conversation_id and pr.created_at <= r.covers_until
        join playbooks p on p.id = pr.playbook_id
        group by p.id, p.name order by chats desc limit 12`),
        db.execute<{ title: string; chats: number }>(sql`
        select title, sum(chats)::int as chats from customer_themes where day > (${since})::date
        group by title order by chats desc limit 8`),
        db.execute<{
          id: string
          conversation_id: string
          covers_until: string
          created_at: string
          score: number | null
          summary: string
          issues: ChatReviewIssue[]
          verdict: 'done' | 'wrong' | null
          customer: string | null
          channel: string | null
        }>(sql`
        select r.id, r.conversation_id, r.covers_until, r.created_at, r.score, r.summary, r.issues, r.verdict,
          ct.name as customer, i.channel
        from ${checkedChats} r
        join conversations cv on cv.id = r.conversation_id
        left join contacts ct on ct.id = cv.contact_id
        left join inboxes i on i.id = cv.inbox_id
        where r.flagged
        order by (r.verdict is null) desc, r.created_at desc
        limit 40`),
        getAgents(db),
      ])
      // The AI reply each issue happened in: its number among the AI's replies in what the check read.
      const flags = await Promise.all(
        flagRows.rows.map(async (r) => {
          const read = await db
            .select({ id: messages.id, content: messages.content, senderType: messages.senderType })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, r.conversation_id),
                eq(messages.isPrivate, false),
                lte(messages.createdAt, new Date(r.covers_until)),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(40)
          const replies = read.reverse().filter((m) => m.senderType === 'ai')
          return {
            id: r.id,
            conversationId: r.conversation_id,
            customer: r.customer,
            channel: r.channel,
            at: new Date(r.created_at).toISOString(),
            score: r.score,
            summary: r.summary,
            issues: r.issues.map((issue) => {
              const reply = replies[issue.reply - 1]
              return { ...issue, messageId: reply?.id ?? null, replyText: reply?.content ?? null }
            }),
            verdict: r.verdict,
          }
        }),
      )
      const t = totals.rows[0] ?? { checked: 0, bad: 0, open: 0, fixed: 0 }
      const nameOf = (key: string) => agents.find((a) => a.key === key)?.name ?? key
      return c.json({
        days,
        checked: t.checked,
        right: t.checked - t.bad,
        flagged: t.bad,
        open: t.open,
        fixed: t.fixed,
        byAgent: agentsRows.rows.map((a) => ({
          key: a.key,
          name: nameOf(a.key),
          checked: a.checked,
          right: a.checked - a.bad,
        })),
        bySkill: skillRows.rows.map((k) => ({ id: k.id, name: k.name, chats: k.chats, right: k.chats - k.bad })),
        themes: themeRows.rows,
        flags,
      } satisfies InspectorReport)
    },
  )

  // Suggested fixes: hand-overs the AI chose (or its replies were stopped), grouped by the reason it gave, and skills
  // whose chats were flagged and wait for a look; at least two chats each, without the ones the team waved off.
  app.get(
    '/fixes',
    zValidator(
      'query',
      z.object({
        days: z.coerce
          .number()
          .pipe(z.union([z.literal(7), z.literal(30)]))
          .default(7),
      }),
    ),
    async (c) => {
      const { days } = c.req.valid('query')
      const since = new Date(Date.now() - days * 24 * 60 * 60_000)
      const [handovers, wrong] = await Promise.all([
        db.execute<{ reason: string; chats: number; ids: string[] }>(sql`
        select trim(data->>'reason') as reason, count(distinct conversation_id)::int as chats,
          (array_agg(distinct conversation_id))[1:5] as ids
        from ai_activity
        where kind = 'handed_over' and created_at > ${since} and data->>'handover' in ('ai-chose', 'guardrail')
          and coalesce(trim(data->>'reason'), '') <> ''
          and not exists (select 1 from dismissed_fixes d where d.key = 'handover:' || lower(trim(ai_activity.data->>'reason')))
        group by 1 having count(distinct conversation_id) >= 2 order by 2 desc limit 6`),
        db.execute<{ id: string; name: string; chats: number; ids: string[] }>(sql`
        select p.id, p.name, count(distinct r.id)::int as chats, (array_agg(distinct r.conversation_id))[1:5] as ids
        from chat_reviews r
        join playbook_runs pr on pr.conversation_id = r.conversation_id and pr.created_at <= r.covers_until
        join playbooks p on p.id = pr.playbook_id
        where r.created_at > ${since} and r.flagged and r.verdict is null
          and not exists (select 1 from dismissed_fixes d where d.key = 'wrong:' || p.id)
        group by p.id, p.name having count(distinct r.id) >= 2 order by 3 desc limit 6`),
      ])
      return c.json({
        days,
        handovers: handovers.rows.map((h) => ({
          key: `handover:${h.reason.toLowerCase()}`,
          reason: h.reason,
          chats: h.chats,
          conversationIds: h.ids,
        })),
        wrong: wrong.rows.map((w) => ({
          key: `wrong:${w.id}`,
          skillId: w.id,
          skill: w.name,
          chats: w.chats,
          conversationIds: w.ids,
        })),
      } satisfies InspectorFixes)
    },
  )

  // "Dismiss" on a suggested fix: it stays gone.
  app.post(
    '/fixes/dismiss',
    can('update', 'Workspace'),
    zValidator('json', z.object({ key: z.string().min(3).max(400) })),
    async (c) => {
      await db
        .insert(dismissedFixes)
        .values({ key: c.req.valid('json').key })
        .onConflictDoNothing()
      return c.json({ ok: true })
    },
  )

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
