import {
  ROUTINE_EVENTS,
  type RoutineHealth,
  type RoutineItem,
  type RoutineRunItem,
  type ShopEventData,
  type ShopEventType,
} from '@harbor/shared'
import { and, desc, eq, getTableColumns, gte, inArray, isNotNull, lte, type SQL, sql } from 'drizzle-orm'
import { getAiSettings } from './ai.ts'
import type { Db } from './index.ts'
import { aiSettings, goals, inboxes, products, routineRuns, routines, shopEvents, telegramBots } from './schema.ts'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Routine = typeof routines.$inferSelect
type RoutineRun = typeof routineRuns.$inferSelect

/** Variants at or below this stock count as running low (as in the daily summary). */
export const LOW_STOCK = 2

export function toRoutineRunItem(r: RoutineRun, cost: number | null = null): RoutineRunItem {
  return {
    id: r.id,
    source: r.source,
    status: r.status,
    report: r.report,
    actions: r.actions,
    error: r.error,
    hasTrace: Boolean(r.aiTraceId),
    cost,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    stopping: Boolean(r.stopRequestedAt) && r.status === 'running',
    outcome: r.outcome,
    seen: Boolean(r.seenAt),
  }
}

/** Runs shown as status dots on each routine in the list. */
const RECENT_RUNS = 7

/** `runs` are the routine's latest runs, newest first. */
export function toRoutineItem(r: Routine, runs: RoutineRun[] = [], running = 0): RoutineItem {
  const [lastRun] = runs
  return {
    id: r.id,
    templateKey: r.templateKey,
    name: r.name,
    instructions: r.instructions,
    trigger: r.trigger,
    followUp: r.followUp,
    builtIn: r.builtIn,
    toolsets: r.toolsets,
    notify: r.notify,
    channels: r.channels,
    enabled: r.enabled,
    agentKey: r.agentKey,
    extraTriggers: r.extraTriggers,
    pausedReason: r.pausedReason,
    lastRun: lastRun ? toRoutineRunItem(lastRun) : null,
    recentRuns: runs
      .slice(0, RECENT_RUNS)
      .reverse()
      .map((run) => ({ id: run.id, status: run.status, startedAt: run.startedAt.toISOString() })),
    running,
    createdAt: r.createdAt.toISOString(),
  }
}

/** The shop's routines, oldest first, each with its latest runs and how many follow-ups it has running. */
export async function listRoutines(db: Db): Promise<RoutineItem[]> {
  const rows = await db.select().from(routines).orderBy(routines.createdAt)
  if (rows.length === 0) return []
  const ranked = db
    .select({
      ...getTableColumns(routineRuns),
      rank: sql<number>`row_number() over (partition by ${routineRuns.routineId} order by ${routineRuns.startedAt} desc)`.as(
        'rank',
      ),
    })
    .from(routineRuns)
    .where(
      inArray(
        routineRuns.routineId,
        rows.map((r) => r.id),
      ),
    )
    .as('ranked')
  const recent = await db.select().from(ranked).where(lte(ranked.rank, RECENT_RUNS)).orderBy(ranked.rank)
  const byRoutine = new Map<string, RoutineRun[]>()
  for (const { rank: _, ...run } of recent) byRoutine.set(run.routineId, [...(byRoutine.get(run.routineId) ?? []), run])
  const active = await db
    .select({ routineId: goals.routineId, count: sql<number>`count(*)::int` })
    .from(goals)
    .where(and(eq(goals.status, 'active'), isNotNull(goals.routineId)))
    .groupBy(goals.routineId)
  const running = new Map(active.map((g) => [g.routineId, g.count]))
  return rows.map((r) => toRoutineItem(r, byRoutine.get(r.id), running.get(r.id)))
}

/** Keys of the ready-made routines already added to this shop. */
export async function installedTemplates(db: Db) {
  return (await getAiSettings(db)).installedTemplates
}

export async function markTemplatesInstalled(db: Db, keys: string[]) {
  await getAiSettings(db)
  const added = sql`string_to_array(${keys.join(',')}, ',')`
  await db
    .update(aiSettings)
    .set({ installedTemplates: sql`array(select distinct unnest(${aiSettings.installedTemplates} || ${added}))` })
}

/** Records something that happened in the current shop, for the routines and app features that listen for it. */
export async function addShopEvent(
  db: Db | Tx,
  event: { type: ShopEventType; subjectId: string; summary: string; data?: ShopEventData; shopId?: string },
) {
  await db.insert(shopEvents).values(event)
}

/**
 * Takes up to `limit` new events from every shop and marks them routed, so each starts its routines once even
 * with several workers. Runs outside any shop.
 */
export async function claimShopEvents(db: Db, limit = 50) {
  const { rows } = await db.execute<{
    id: string
    shop_id: string
    type: ShopEventType
    subject_id: string
    summary: string
    data: ShopEventData | null
  }>(sql`
    update shop_events set routed_at = now()
    where id in (select id from shop_events where routed_at is null order by created_at limit ${limit}
      for update skip locked)
    returning id, shop_id, type, subject_id, summary, data`)
  return rows.map((r) => ({
    id: r.id,
    shopId: r.shop_id,
    type: r.type,
    subjectId: r.subject_id,
    summary: r.summary,
    data: r.data,
  }))
}

/** Whether anything in the shop wants this event: a switched-on routine, or a webhook. */
const listens = (shop: SQL, event: string) => sql`(exists (select 1 from routines r where r.shop_id = ${shop}
    and r.enabled and r.trigger->>'type' = 'event' and r.trigger->>'event' = ${event})
  or exists (select 1 from webhooks w where w.shop_id = ${shop} and w.enabled and ${event} = any(w.events)))`

/**
 * Notices the events no single write announces, in every shop: chats waiting over an hour since the
 * customer's last message, customers who stopped replying, products that ran low (once a week per variant),
 * and chats that went quiet or keep going. Runs outside any shop.
 */
export async function detectShopEvents(db: Db) {
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select c.shop_id, 'chat.waiting', c.id::text,
      coalesce(ct.name, ct.phone, 'A customer') || ' has waited ' ||
        round(extract(epoch from now() - m.created_at) / 3600)::int || 'h for a reply: "' || left(m.content, 120) || '"'
    from conversations c join contacts ct on ct.id = c.contact_id
    join lateral (select * from messages m where m.conversation_id = c.id and m.sender_type <> 'system'
      and not m.is_private order by m.created_at desc limit 1) m on true
    where c.status <> 'resolved' and m.direction = 'inbound'
      and m.created_at < now() - interval '1 hour' and m.created_at > now() - interval '2 days'
      and ${listens(sql`c.shop_id`, 'chat.waiting')}
      and not exists (select 1 from shop_events e where e.shop_id = c.shop_id and e.type = 'chat.waiting'
        and e.subject_id = c.id::text and e.created_at > m.created_at)`)
  // A customer who chatted stopped replying: the shop spoke last, over an hour ago.
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select c.shop_id, 'chat.quiet', c.id::text,
      coalesce(ct.name, ct.phone, 'A customer') || ' stopped replying ' ||
        round(extract(epoch from now() - m.created_at) / 3600)::int || 'h ago'
    from conversations c join contacts ct on ct.id = c.contact_id
    join lateral (select * from messages m where m.conversation_id = c.id and m.sender_type <> 'system'
      and not m.is_private order by m.created_at desc limit 1) m on true
    where c.status <> 'resolved' and ct.opted_out_at is null and m.direction = 'outbound'
      and m.created_at < now() - interval '1 hour' and m.created_at > now() - interval '3 days'
      and (select count(*) from messages i where i.conversation_id = c.id and i.direction = 'inbound') >= 2
      and exists (select 1 from routines r where r.shop_id = c.shop_id and r.enabled
        and r.trigger->>'type' = 'event' and r.trigger->>'event' = 'chat.quiet')
      and not exists (select 1 from shop_events e where e.shop_id = c.shop_id and e.type = 'chat.quiet'
        and e.subject_id = c.id::text and e.created_at > m.created_at)`)
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select p.shop_id, 'stock.low', v.id::text,
      p.name || case when v.label = 'Default' then '' else ' (' || v.label || ')' end || ' has ' || v.stock || ' left'
    from product_variants v join products p on p.id = v.product_id
    where p.active and p.duration_minutes is null and v.stock <= ${LOW_STOCK}
      and ${listens(sql`p.shop_id`, 'stock.low')}
      and not exists (select 1 from shop_events e where e.shop_id = p.shop_id and e.type = 'stock.low'
        and e.subject_id = v.id::text and e.created_at > now() - interval '7 days')`)
  // Services (a booking length) have no stock, so none of these are about them.
  // stock.back: an option that sold out has stock again. stock.out marks the sell-out so each comeback counts once;
  // both only where a routine listens for comebacks.
  const listening = listens(sql`p.shop_id`, 'stock.back')
  const lastStockEvent = sql`(select e.type from shop_events e where e.shop_id = p.shop_id
    and e.subject_id = v.id::text and e.type in ('stock.out', 'stock.back') order by e.created_at desc limit 1)`
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select p.shop_id, 'stock.out', v.id::text,
      p.name || case when v.label = 'Default' then '' else ' (' || v.label || ')' end || ' sold out'
    from product_variants v join products p on p.id = v.product_id
    where p.active and p.duration_minutes is null and v.stock <= 0 and ${listening} and coalesce(${lastStockEvent}, '') <> 'stock.out'`)
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select p.shop_id, 'stock.back', v.id::text,
      p.name || case when v.label = 'Default' then '' else ' (' || v.label || ')' end || ' is back in stock ('
        || v.stock || ' now; option id ' || v.id::text || ')'
    from product_variants v join products p on p.id = v.product_id
    where p.active and p.duration_minutes is null and v.stock > 0 and ${listening} and ${lastStockEvent} = 'stock.out'`)
  // The app's own chat events, for every chat (not only where a routine listens): memory and quality checks.
  // chat.idle: quiet for 30 minutes, once per quiet spell.
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select c.shop_id, 'chat.idle', c.id::text, 'The chat went quiet'
    from conversations c
    where c.last_message_at < now() - interval '30 minutes' and c.last_message_at > now() - interval '3 days'
      and not exists (select 1 from shop_events e where e.subject_id = c.id::text and e.type = 'chat.idle'
        and e.created_at > c.last_message_at)`)
  // chat.busy: still going, but 2 hours or 20 messages since the last idle or busy event, so memory keeps up.
  await db.execute(sql`
    insert into shop_events (shop_id, type, subject_id, summary)
    select c.shop_id, 'chat.busy', c.id::text, 'The chat is still going'
    from conversations c
    left join lateral (select max(e.created_at) as at from shop_events e
      where e.subject_id = c.id::text and e.type in ('chat.idle', 'chat.busy')) last on true
    where c.last_message_at >= now() - interval '30 minutes'
      and (coalesce(last.at, c.created_at) < now() - interval '2 hours'
        or (select count(*) from messages m where m.conversation_id = c.id and m.sender_type <> 'system'
          and not m.is_private and m.created_at > coalesce(last.at, 'epoch'::timestamptz)) >= 20)`)
  // Routed events older than a month are history nobody reads.
  await db.execute(sql`delete from shop_events where routed_at < now() - interval '30 days'`)
}

/** The enabled routines of the current shop that start on this event (none for the app's own chat events). */
export async function routinesForEvent(db: Db, event: ShopEventType) {
  return db
    .select({ id: routines.id })
    .from(routines)
    .where(
      and(
        eq(routines.enabled, true),
        sql`${routines.trigger}->>'type' = 'event'`,
        sql`${routines.trigger}->>'event' = ${event}`,
      ),
    )
}

const SKIPS_SHOWN_DAYS = 7

/** What a routine's event needs set up before it can ever happen. */
const EVENT_NEEDS: Partial<Record<keyof typeof ROUTINE_EVENTS, 'shopify' | 'products' | 'channel'>> = {
  'checkout.abandoned': 'shopify',
  'stock.low': 'products',
  'stock.back': 'products',
  'chat.waiting': 'channel',
  'chat.quiet': 'channel',
  'restock.requested': 'channel',
  'price.requested': 'channel',
}

/**
 * Why a routine may be doing nothing, from facts the shop already has: setup it needs (a Shopify store for left
 * checkouts, a channel for chat events, Telegram for reports sent only there), when its event last happened, and
 * the runs it skipped lately with why. `store` is the shop's online store, if any.
 */
export async function routineHealth(
  db: Db,
  routine: Routine,
  store: { kind: string; lastError: string | null } | null,
): Promise<RoutineHealth> {
  const event = routine.trigger.type === 'event' ? routine.trigger.event : null
  const need = event ? EVENT_NEEDS[event] : undefined
  let needs: string | null = null
  if (need === 'shopify') {
    if (store?.kind !== 'shopify') needs = 'Connect your Shopify store (Settings → Connectors)'
    else if (store.lastError) needs = `Your Shopify store has a problem: ${store.lastError}`
  } else if (need === 'products') {
    const [one] = await db.select({ id: products.id }).from(products).limit(1)
    if (!one) needs = 'Add your products first'
  } else if (need === 'channel') {
    const [one] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!one) needs = 'Connect a chat channel first (Settings → Channels)'
  }
  if (!needs && !routine.followUp && routine.notify !== 'never' && routine.channels.every((c) => c === 'telegram')) {
    const [bot] = await db.select({ id: telegramBots.botId }).from(telegramBots).limit(1)
    if (!bot) needs = 'Connect Telegram to get its reports (Settings → Telegram)'
  }

  const [last] = event
    ? await db
        .select({ at: shopEvents.createdAt })
        .from(shopEvents)
        .where(eq(shopEvents.type, event))
        .orderBy(desc(shopEvents.createdAt))
        .limit(1)
    : []
  const reasons = await db
    .select({ reason: sql<string>`coalesce(${routineRuns.error}, 'Skipped')`, count: sql<number>`count(*)::int` })
    .from(routineRuns)
    .where(
      and(
        eq(routineRuns.routineId, routine.id),
        eq(routineRuns.status, 'skipped'),
        gte(routineRuns.startedAt, new Date(Date.now() - SKIPS_SHOWN_DAYS * 86_400_000)),
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`2 desc`)
  return {
    needs,
    waitingFor: event ? { event: ROUTINE_EVENTS[event], lastAt: last?.at.toISOString() ?? null } : null,
    skipped: { total: reasons.reduce((n, r) => n + r.count, 0), reasons },
  }
}

/**
 * Routine runs for the teammate's work list (the nav's live dot): everything still running or waiting on an owner
 * who hasn't looked yet, plus what ended in the last `days`, newest first. Skipped runs (nothing to do before the AI started) are left out.
 */
export async function routineRunsForTasks(db: Db, days = 7, limit = 100) {
  const since = new Date(Date.now() - days * 86_400_000)
  return db
    .select({
      id: routineRuns.id,
      routineId: routineRuns.routineId,
      name: routines.name,
      agentKey: routines.agentKey,
      status: routineRuns.status,
      outcome: routineRuns.outcome,
      report: routineRuns.report,
      error: routineRuns.error,
      startedAt: routineRuns.startedAt,
      finishedAt: routineRuns.finishedAt,
      seenAt: routineRuns.seenAt,
    })
    .from(routineRuns)
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(
      and(
        sql`${routineRuns.status} <> 'skipped'`,
        sql`(${routineRuns.startedAt} >= ${since} or ${routineRuns.status} = 'running' or (${routineRuns.outcome} = 'needs_you' and ${routineRuns.seenAt} is null))`,
      ),
    )
    .orderBy(desc(routineRuns.startedAt))
    .limit(limit)
}
