import { type Db, getDb, getWorkspace, recentChatResults, sql, todayData } from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { formatMoney, LOST_REASON_LABELS, type TargetItem, type TodayData, type TodayItem } from '@harbor/shared'

/** How many waiting items the brief lists, and how many get a one-tap button. */
const LISTED = 5
const BUTTONS = 3

export type BriefButton = { text: string; data?: string; url?: string }

/** The morning brief: its text (Markdown, as routine reports are) and one-tap buttons for Telegram. */
export type Brief = { report: string; buttons: BriefButton[][]; weekly: boolean; needsYou: number }

/** How long until a time, roughly: "30 min", "5 h", "2 days". */
function until(at: string, now: Date) {
  const minutes = Math.max(1, Math.round((new Date(at).getTime() - now.getTime()) / 60_000))
  if (minutes < 60) return `${minutes} min`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`
  return `${Math.round(minutes / 1440)} days`
}

/** "Refund NPR 2,450 to Sita · expires in 2 days". */
function line(item: TodayItem, now: Date) {
  const due = item.dueAt ? ` · ${item.kind === 'post' ? 'goes out' : 'expires'} in ${until(item.dueAt, now)}` : ''
  return `${item.title}${due}`
}

/**
 * A one-tap answer for Telegram, when the item has one Telegram already handles (asks and orders), numbered like
 * its line in the list so "3. Confirm" says which.
 */
function button(item: TodayItem, n: number): BriefButton | null {
  const a = item.action
  if (a.do === 'approve') return { text: `${n}. ${a.label}`, data: `approve:${a.askId}` }
  if (a.do === 'confirm_order') return { text: `${n}. ${a.label}`, data: `confirm:${a.orderId}` }
  return null
}

/** Last 7 days against the 7 before, for Monday's brief. */
async function lastWeek(db: Db) {
  const { rows } = await db.execute<{ total: number; orders: number; before: number }>(sql`
    select coalesce(sum(total) filter (where created_at > now() - interval '7 days'), 0)::float as total,
      count(*) filter (where created_at > now() - interval '7 days')::int as orders,
      coalesce(sum(total) filter (where created_at <= now() - interval '7 days'), 0)::float as before
    from orders where status <> 'cancelled' and created_at > now() - interval '14 days'`)
  return rows[0] ?? { total: 0, orders: 0, before: 0 }
}

/** "Dashain sales: NPR 120,000 of NPR 300,000 · behind · 12 days left." */
function targetLine(t: TargetItem) {
  const n = (v: number) =>
    t.measure === 'sales'
      ? formatMoney(v, t.currency)
      : `${Math.round(v)} ${t.measure === 'orders' ? 'orders' : 'customers'}`
  return `${t.name}: ${n(t.done)} of ${n(t.goal)}${t.state === 'behind' ? ' · behind' : ''} · ${t.daysLeft} ${t.daysLeft === 1 ? 'day' : 'days'} left.`
}

/** "Shoppers the AI chatted with: 42 bought, 31 didn't (most: sold out), 2 sent back." */
export function chatResultsLine(r: Awaited<ReturnType<typeof recentChatResults>>) {
  const most = r.reason ? ` (most: ${LOST_REASON_LABELS[r.reason].toLowerCase()})` : ''
  const back = r.returned ? `, ${r.returned} sent back` : ''
  return `Shoppers the AI chatted with: ${r.bought} bought, ${r.lost} didn’t${most}${back}.`
}

const change = (now: number, before: number) =>
  before > 0 && now !== before
    ? `, ${now > before ? 'up' : 'down'} ${Math.abs(Math.round(((now - before) / before) * 100))}%`
    : ''

/**
 * One question worth asking the assistant this week, from what the shop saw: the biggest topic customers raised, or
 * the main reason buyers didn't get a link. Picked in code, so it costs nothing.
 */
export function weeklyQuestion(data: TodayData) {
  const topic = data.themes?.items[0]
  if (topic) return `What did customers who asked about “${topic.title}” end up buying, and what could I offer them?`
  const reason = data.demand.reasons.find((r) => r.reason !== 'No reason noted')
  if (reason) return `How many sales did “${reason.reason}” cost me this month, and how do I fix it?`
  return 'Which products sold best last week, and do I have enough stock of them?'
}

/**
 * The daily digest, built in code from the same data as Home: how yesterday went, what needs you (with
 * one-tap buttons on Telegram), and unmet demand. On Mondays it adds last week's numbers (with how the AI's shoppers
 * went) and one question worth asking, with a link that opens the assistant with it.
 */
export async function buildBrief(db: Db = getDb(), now = new Date(), appUrl = publicUrl): Promise<Brief> {
  const data = await todayData(db)
  const { name, timezone } = await getWorkspace(db)
  const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short' }).format(now)
  const weekly = weekday === 'Mon'
  const { total, orders, weekAgo, currency } = data.sold
  const lines: string[] = [
    `**Today at ${name}**`,
    total > 0
      ? `Since yesterday: ${formatMoney(total, currency)} from ${orders} ${orders === 1 ? 'order' : 'orders'}${change(total, weekAgo)}.`
      : 'No sales since yesterday.',
  ]
  lines.push(...data.targets.map(targetLine))
  if (weekly) {
    const week = await lastWeek(db)
    lines.push(
      `Last week: ${formatMoney(week.total, currency)} from ${week.orders} orders${change(week.total, week.before)}.`,
    )
    const results = await recentChatResults(db)
    if (results.bought + results.lost > 0) lines.push(chatResultsLine(results))
  }
  const needs = data.needs
  lines.push('', needs.length ? `**Needs you · ${needs.length}**` : 'Nothing needs you right now.')
  lines.push(...needs.slice(0, LISTED).map((item, i) => `${i + 1}. ${line(item, now)}`))
  if (needs.length > LISTED) lines.push(`…and ${needs.length - LISTED} more on Home.`)
  if (data.bookings.length) {
    const { timezone: tz } = await getWorkspace(db)
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    lines.push(
      '',
      `**Bookings today · ${data.bookings.length}**`,
      ...data.bookings.map((b) => `${time.format(new Date(b.startsAt))} ${b.customer} · ${b.service}`),
    )
  }
  const missed = data.demand.asked - data.demand.linked
  if (missed > 0) {
    const top = data.demand.reasons[0]
    lines.push(
      '',
      `Unmet demand: ${missed} of ${data.demand.asked} ready to buy got no checkout link${top ? ` (${top.reason})` : ''}.`,
    )
  }
  if (weekly) {
    const question = weeklyQuestion(data)
    lines.push(
      '',
      'A question worth asking this week:',
      `[${question}](${appUrl}/assistant?draft=${encodeURIComponent(question)})`,
    )
  }
  const taps = needs
    .map(button)
    .filter((b): b is BriefButton => b !== null)
    .slice(0, BUTTONS)
  const buttons: BriefButton[][] = [
    ...(taps.length ? [taps.slice(0, 2), ...(taps.length > 2 ? [taps.slice(2)] : [])] : []),
    [{ text: 'Open Home', url: `${appUrl}/home` }],
  ]
  return { report: lines.join('\n'), buttons, weekly, needsYou: needs.length }
}
