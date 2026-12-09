import { type CustomerInsights, formatMoney } from '@harbor/shared'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const STAGE: Record<CustomerInsights['stage'], string> = {
  new: 'new customer (first order recently)',
  regular: 'regular customer, on time for their usual next order',
  one_time: 'bought once',
  at_risk: 'at risk: late for their usual next order',
  lapsed: 'lapsed: has not ordered for a long time',
  window_shopper: 'window shopper: has asked several times but never ordered',
  lead: 'has not ordered yet',
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const daysSince = (iso: string) => Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000)

/**
 * One customer's buying as short plain lines, for the AI's instructions and the assistant's answers. Only facts
 * worked out from orders; predictions say how sure they are.
 */
export function describeInsights(i: CustomerInsights) {
  const lines = [`Stage: ${i.vip ? 'VIP (one of the best customers), ' : ''}${STAGE[i.stage]}.`]
  if (i.orders > 0) {
    lines.push(
      `Orders: ${i.orders}${i.cancelled ? ` (+${i.cancelled} cancelled)` : ''}, ${formatMoney(i.totalSpent, i.currency)} in total, ` +
        `about ${formatMoney(Math.round(i.averageOrder), i.currency)} each; last on ${i.lastOrderAt ? `${day(i.lastOrderAt)} (${daysSince(i.lastOrderAt)} days ago)` : 'unknown'}.`,
    )
  }
  if (i.gapDays && i.nextDueAt) {
    const due = new Date(i.nextDueAt).getTime()
    const when =
      due < Date.now() ? `${daysSince(i.nextDueAt)} days overdue` : `next expected around ${day(i.nextDueAt)}`
    lines.push(
      `Rhythm: buys about every ${Math.round(i.gapDays)} days, ${when}${i.rhythm === 'early' ? ' (a guess from two orders)' : ''}.`,
    )
  }
  const likes = [...i.topCategories, ...i.topProducts].map((x) => x.name)
  if (likes.length) lines.push(`Likes: ${likes.slice(0, 4).join(', ')}.`)
  if (i.topOptions.length) lines.push(`Usually picks: ${i.topOptions.map((x) => x.name).join(', ')}.`)
  const habits = [
    i.codShare !== null && i.orders >= 2 && i.codShare >= 0.6 && 'usually pays cash on delivery',
    i.codShare !== null && i.orders >= 2 && i.codShare <= 0.2 && 'usually pays online',
    i.busyMonths.length > 0 && `buys most in ${i.busyMonths.map((m) => MONTHS[m - 1]).join(' and ')}`,
  ].filter(Boolean)
  if (habits.length) lines.push(`Habits: ${habits.join('; ')}.`)
  return lines.join('\n')
}
