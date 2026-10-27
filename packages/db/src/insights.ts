import { type CustomerInsights, DEFAULT_SEGMENT_RULES, type SegmentRules } from '@omni/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { customerInsights, workspaceSettings } from './schema.ts'
import { requireShopId } from './tenant.ts'

export async function getSegmentRules(db: Db): Promise<SegmentRules> {
  const [row] = await db.select({ rules: workspaceSettings.segmentRules }).from(workspaceSettings)
  return { ...DEFAULT_SEGMENT_RULES, ...row?.rules }
}

/** Matches how the goals code spots cash on delivery in free-text payment methods. */
const COD = 'cash|cod|delivery'

/**
 * Works out every customer's buying in the current shop in one statement, so spend percentiles (and with them
 * VIP) are consistent across customers. Cancelled orders count as cancelled only. Orders on the same day count
 * as one buying day for the rhythm; the usual gap is the median gap, at least a week when judging lateness.
 */
export async function recomputeInsights(db: Db) {
  const shop = requireShopId()
  const r = await getSegmentRules(db)
  const vipPercentile = 1 - r.vipTopPercent / 100
  await db.execute(sql`
    with good as (
      select contact_id, id, created_at, total::float as total, payment_method, currency
      from orders where shop_id = ${shop} and contact_id is not null and status <> 'cancelled'
    ),
    cancelled as (
      select contact_id, count(*)::int as n from orders
      where shop_id = ${shop} and contact_id is not null and status = 'cancelled' group by 1
    ),
    days as (select contact_id, date_trunc('day', created_at) as d from good group by 1, 2),
    gaps as (
      select contact_id, extract(epoch from d - lag(d) over (partition by contact_id order by d)) / 86400 as gap
      from days
    ),
    rhythm as (
      select contact_id, count(*)::int + 1 as buying_days,
        percentile_cont(0.5) within group (order by gap) as gap_days
      from gaps where gap is not null group by 1
    ),
    agg as (
      select contact_id, count(*)::int as orders, sum(total) as spent, avg(total) as average_order,
        mode() within group (order by currency) as currency,
        min(created_at) as first_at, max(created_at) as last_at,
        (array_agg(created_at order by created_at desc))[1:24] as recent,
        avg(case when payment_method ~* ${COD} then 1.0 else 0.0 end) as cod_share
      from good group by 1
    ),
    ranked as (select *, percent_rank() over (order by spent) as percentile from agg),
    items as (
      select g.contact_id, oi.product_name, oi.variant_label, p.category, oi.quantity
      from order_items oi
      join good g on g.id = oi.order_id
      left join product_variants v on v.id = oi.variant_id
      left join products p on p.id = v.product_id
    ),
    top_products as (
      select contact_id, product_name as name, sum(quantity)::int as n,
        row_number() over (partition by contact_id order by sum(quantity) desc, product_name) as rn
      from items group by 1, 2
    ),
    top_options as (
      select contact_id, trim(part) as name, sum(quantity)::int as n,
        row_number() over (partition by contact_id order by sum(quantity) desc, trim(part)) as rn
      from items, unnest(string_to_array(variant_label, '/')) as part
      where variant_label <> 'Default' and trim(part) <> '' group by 1, 2
    ),
    top_categories as (
      select contact_id, category as name, sum(quantity)::int as n,
        row_number() over (partition by contact_id order by sum(quantity) desc, category) as rn
      from items where category is not null and category <> '' group by 1, 2
    ),
    top_months as (
      select contact_id, m, count(*) as n, row_number() over (partition by contact_id order by count(*) desc, m) as rn
      from (select contact_id, extract(month from created_at)::int as m from good) x group by 1, 2
    ),
    said as (
      select c.contact_id, count(*)::int as n from messages m
      join conversations c on c.id = m.conversation_id
      where m.shop_id = ${shop} and m.sender_type = 'contact' group by 1
    ),
    people as (select contact_id from agg union select contact_id from said),
    facts as (
      select p.contact_id, a.orders, a.spent, a.average_order, a.currency, a.first_at, a.last_at, a.recent,
        a.cod_share, a.percentile, coalesce(cn.n, 0) as cancelled, coalesce(s.n, 0) as said,
        rh.buying_days, rh.gap_days,
        extract(epoch from now() - a.last_at) / 86400 as since,
        greatest(rh.gap_days, 7) as judged_gap
      from people p
      left join ranked a on a.contact_id = p.contact_id
      left join rhythm rh on rh.contact_id = p.contact_id
      left join cancelled cn on cn.contact_id = p.contact_id
      left join said s on s.contact_id = p.contact_id
    )
    insert into customer_insights (
      contact_id, shop_id, stage, vip, spend_percentile, orders, cancelled, total_spent, average_order, currency,
      first_order_at, last_order_at, order_dates, rhythm, gap_days, next_due_at, top_products, top_options,
      top_categories, cod_share, busy_months, messages, computed_at
    )
    select f.contact_id, ${shop},
      case
        when f.orders is null then
          case when f.said >= ${r.windowShopperMessages} then 'window_shopper' else 'lead' end
        when f.gap_days is null then
          case
            when f.since <= ${r.newDays} then 'new'
            when f.since > ${r.lapsedDays} then 'lapsed'
            when f.since > ${r.atRiskDays} then 'at_risk'
            else 'one_time'
          end
        when f.since > ${r.lapsedDays} or f.since > f.judged_gap * (1 + ${r.lapsedLate}::float) then 'lapsed'
        when f.since > f.judged_gap * (1 + ${r.atRiskLate}::float) then 'at_risk'
        else 'regular'
      end,
      coalesce(f.orders >= ${r.vipMinOrders} or (f.orders >= 2 and f.percentile >= ${vipPercentile}::float), false),
      f.percentile, coalesce(f.orders, 0), f.cancelled, coalesce(f.spent, 0), coalesce(f.average_order, 0),
      coalesce(f.currency, (select currency from workspace_settings where shop_id = ${shop}), 'USD'),
      f.first_at, f.last_at,
      coalesce(array(select d from unnest(f.recent) d order by d), '{}'),
      case when f.buying_days >= 3 then 'steady' when f.buying_days = 2 then 'early' else 'none' end,
      f.gap_days,
      case when f.gap_days is not null then f.last_at + make_interval(secs => f.gap_days * 86400) end,
      coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.rn)
        from top_products x where x.contact_id = f.contact_id and x.rn <= 3), '[]'),
      coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.rn)
        from top_options x where x.contact_id = f.contact_id and x.rn <= 4), '[]'),
      coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'count', x.n) order by x.rn)
        from top_categories x where x.contact_id = f.contact_id and x.rn <= 3), '[]'),
      f.cod_share,
      coalesce(array(select x.m from top_months x where x.contact_id = f.contact_id and x.rn <= 3 and x.n >= 2
        order by x.rn), '{}'),
      f.said, now()
    from facts f
    on conflict (contact_id) do update set
      stage = excluded.stage, vip = excluded.vip, spend_percentile = excluded.spend_percentile,
      orders = excluded.orders, cancelled = excluded.cancelled, total_spent = excluded.total_spent,
      average_order = excluded.average_order, currency = excluded.currency,
      first_order_at = excluded.first_order_at, last_order_at = excluded.last_order_at,
      order_dates = excluded.order_dates, rhythm = excluded.rhythm, gap_days = excluded.gap_days,
      next_due_at = excluded.next_due_at, top_products = excluded.top_products,
      top_options = excluded.top_options, top_categories = excluded.top_categories,
      cod_share = excluded.cod_share, busy_months = excluded.busy_months, messages = excluded.messages,
      computed_at = excluded.computed_at`)
}

/** When the shop's insights were last worked out, or null when never. */
export async function insightsComputedAt(db: Db) {
  const [row] = await db.select({ at: sql<Date | null>`max(${customerInsights.computedAt})` }).from(customerInsights)
  return row?.at ? new Date(row.at) : null
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)

/** The customer's insights as the API and the AI see them, or undefined before the worker has worked them out. */
export async function getCustomerInsights(db: Db, contactId: string): Promise<CustomerInsights | undefined> {
  const [row] = await db.select().from(customerInsights).where(eq(customerInsights.contactId, contactId))
  if (!row) return undefined
  const { shopId: _, ...rest } = row
  return {
    ...rest,
    firstOrderAt: iso(row.firstOrderAt),
    lastOrderAt: iso(row.lastOrderAt),
    nextDueAt: iso(row.nextDueAt),
    orderDates: row.orderDates.map((d) => new Date(d).toISOString()),
    computedAt: new Date(row.computedAt).toISOString(),
  }
}
