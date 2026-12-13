import { CHAT_RESULT_WINDOW_DAYS, type ChatResult, type ChatResultCredit, type LostReason } from '@harbor/shared'
import { desc, eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { chatResults, conversations } from './schema.ts'

/**
 * Chat results (see CHAT_RESULTS in @harbor/shared): a row for each stretch of chat the AI handled, written when the
 * chat goes quiet, then settled from the chat's orders and returns. Plain SQL over the shop's own data, no AI.
 */

/** A result whose settling changed it, as settleChatResults returns it. */
export type SettledResult = {
  id: string
  conversationId: string
  startedAt: Date
  endedAt: Date
  result: ChatResult
  credit: ChatResultCredit | null
  sales: number
  returned: number
}

/** Sales are re-checked this long after a stretch ends, so a cancelled order or a later return still counts. */
const RECHECK_DAYS = 60

/**
 * Writes the stretch that just went quiet: from the first message after the last stretch to now. Only stretches
 * where the AI replied and the customer wrote count. The caller settles it next, so an order placed in the chat shows.
 */
export async function recordChatResult(db: Db, conversationId: string) {
  const [chat] = await db
    .select({ lastMessageAt: conversations.lastMessageAt, agentKey: conversations.agentKey })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  if (!chat?.lastMessageAt) return null
  const [previous] = await db
    .select({ endedAt: chatResults.endedAt })
    .from(chatResults)
    .where(eq(chatResults.conversationId, conversationId))
    .orderBy(desc(chatResults.endedAt))
    .limit(1)
  const since = previous?.endedAt ?? new Date(0)
  const until = chat.lastMessageAt
  if (until <= since) return null

  const { rows } = await db.execute<{
    started_at: Date | null
    ai_replied: boolean | null
    customer_wrote: boolean | null
    team_helped: boolean | null
    shopping: boolean
    trial_id: string | null
    tried: boolean | null
  }>(sql`
    with stretch as (
      select m.id, m.sender_type, m.checks, m.created_at from messages m
      where m.conversation_id = ${conversationId} and not m.is_private
        and m.created_at > ${since} and m.created_at <= ${until}
    ),
    s as (
      select min(created_at) as started_at,
        bool_or(sender_type = 'ai') as ai_replied,
        bool_or(sender_type = 'contact') as customer_wrote,
        -- Broadcasts are sent by a teammate but aren't replies to anyone.
        bool_or(sender_type = 'user' and not exists (
          select 1 from broadcast_recipients br where br.message_id = stretch.id)) as team_helped,
        bool_or(sender_type = 'contact' and checks->>'buying' in ('interested', 'ready')) as buying
      from stretch
    )
    select s.started_at, s.ai_replied, s.customer_wrote, s.team_helped,
      coalesce(s.buying, false)
        or exists (select 1 from product_searches ps where ps.conversation_id = ${conversationId}
          and ps.created_at > ${since} and ps.created_at <= ${until})
        or exists (select 1 from price_offers po where po.conversation_id = ${conversationId}
          and po.created_at > ${since} and po.created_at <= ${until})
        or exists (select 1 from orders o where o.conversation_id = ${conversationId}
          and o.created_at > ${since} and o.created_at <= ${until}) as shopping,
      tc.trial_id, tc.tried
    from s
    left join lateral (
      select c.trial_id, c.tried from agent_trial_chats c
      join agent_trials t on t.id = c.trial_id
      where c.conversation_id = ${conversationId} and c.created_at <= ${until}
        and (t.ended_at is null or t.ended_at >= s.started_at)
      order by c.created_at desc limit 1
    ) tc on true`)
  const s = rows[0]
  if (!s?.started_at || !s.ai_replied || !s.customer_wrote) return null

  const [saved] = await db
    .insert(chatResults)
    .values({
      conversationId,
      agentKey: chat.agentKey,
      startedAt: new Date(s.started_at),
      endedAt: until,
      shopping: s.shopping,
      teamHelped: Boolean(s.team_helped),
      trialId: s.trial_id,
      tried: s.tried,
    })
    // Two quiet events for the same stretch write it once.
    .onConflictDoNothing()
    .returning({ id: chatResults.id })
  return saved ?? null
}

/**
 * Works each recent stretch's result out again from the chat's orders and returns, so it is always right whatever
 * changed (an order placed, cancelled or sent back). Each order counts once, for the latest stretch that started
 * before it, if it came before that stretch's window ended. Only rows whose result changed are written, and returned.
 */
export async function settleChatResults(db: Db, conversationId?: string) {
  const oneChat = conversationId ? sql`and r.conversation_id = ${conversationId}` : sql``
  const window = sql`make_interval(days => ${CHAT_RESULT_WINDOW_DAYS})`
  const { rows } = await db.execute<SettledResult>(sql`
    with recent as (
      select r.* from chat_results r
      where r.ended_at > now() - make_interval(days => ${RECHECK_DAYS}) ${oneChat}
    ),
    picked as (
      select distinct on (o.id) o.id as order_id, r.id as result_id, o.total, o.created_by, o.returned_at,
        o.created_at
      from orders o
      join recent r on r.conversation_id = o.conversation_id
        and o.created_at >= r.started_at and o.created_at <= r.ended_at + ${window}
      where o.status <> 'cancelled'
      order by o.id, r.started_at desc
    ),
    per as (
      select p.result_id,
        array_agg(p.order_id order by p.created_at) as order_ids,
        sum(p.total) as sales,
        -- The whole order sent back, else the refunds accepted for it (an exchange or replacement keeps the sale).
        sum(case when p.returned_at is not null then p.total else coalesce((
          select sum(rt.amount) from returns rt
          where rt.order_id = p.order_id and rt.wants = 'refund' and rt.state in ('accepted', 'received', 'closed')
        ), 0) end) as returned,
        bool_or(p.created_by = 'ai') as ai_order,
        bool_or(exists (
          select 1 from order_items oi
          join product_variants v on v.id = oi.variant_id
          join product_searches ps on v.product_id = any(ps.shown_ids)
          where oi.order_id = p.order_id and ps.conversation_id = r.conversation_id
            and ps.created_at >= r.started_at and ps.created_at <= p.created_at
        )) as suggested
      from picked p
      join recent r on r.id = p.result_id
      group by p.result_id
    ),
    next as (
      select r.id,
        coalesce(per.order_ids, '{}'::uuid[]) as order_ids,
        coalesce(per.sales, 0) as sales,
        coalesce(per.returned, 0) as returned,
        case when per.ai_order then 'ai_order' when per.suggested then 'suggested'
          when per.result_id is not null then 'after_chat' end as credit,
        case when per.result_id is not null then 'sold'
          when r.ended_at + ${window} > now() then 'open'
          when r.shopping then 'lost' else 'support' end as result
      from recent r
      left join per on per.result_id = r.id
    )
    update chat_results r set
      order_ids = n.order_ids, sales = n.sales, returned = n.returned, credit = n.credit, result = n.result,
      settled_at = case when n.result = 'open' then null else coalesce(r.settled_at, now()) end,
      -- A lost chat that turns into a sale (an order placed late, a cancel undone) no longer has a reason.
      lost_reason = case when n.result = 'lost' then r.lost_reason end,
      lost_note = case when n.result = 'lost' then r.lost_note end,
      updated_at = now()
    from next n
    where r.id = n.id
      and (r.result, r.order_ids, r.sales, r.returned, r.credit)
        is distinct from (n.result, n.order_ids, n.sales, n.returned, n.credit)
    returning r.id, r.conversation_id as "conversationId", r.started_at as "startedAt", r.ended_at as "endedAt",
      r.result, r.credit, r.sales::float as sales, r.returned::float as returned`)
  return rows
}

/** Results settled in the last few days: shoppers who bought and didn't, sales sent back, and the main reason. */
export async function recentChatResults(db: Db, days = 7) {
  const { rows } = await db.execute<{ bought: number; lost: number; returned: number; reason: LostReason | null }>(sql`
    select count(*) filter (where result = 'sold')::int as bought,
      count(*) filter (where result = 'lost')::int as lost,
      count(*) filter (where result = 'sold' and returned > 0)::int as returned,
      mode() within group (order by lost_reason) filter (where result = 'lost') as reason
    from chat_results where settled_at > now() - make_interval(days => ${days})`)
  return rows[0] ?? { bought: 0, lost: 0, returned: 0, reason: null }
}
