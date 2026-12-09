import { formatMoney, type OrderLine, type OrderStatus, type OrderView } from '@harbor/shared'
import { differenceInCalendarDays, format } from 'date-fns'
import type { OrderAction } from '@/lib/api'

/** Where an order stands: its status, or for a sent one whether it arrived or came back. */
export type OrderStage = OrderStatus | 'delivered' | 'returned'
export const orderStage = (order: Pick<OrderView, 'status' | 'deliveredAt' | 'returnedAt'>): OrderStage => {
  if (order.status !== 'fulfilled') return order.status
  if (order.returnedAt) return 'returned'
  return order.deliveredAt ? 'delivered' : 'fulfilled'
}

export const statusMeta: Record<OrderStage, { label: string }> = {
  pending: { label: 'To confirm' },
  confirmed: { label: 'To ship' },
  fulfilled: { label: 'Shipped' },
  delivered: { label: 'Delivered' },
  returned: { label: 'Came back' },
  cancelled: { label: 'Cancelled' },
}

export const lineName = (line: OrderLine) =>
  line.variantLabel === 'Default' ? line.productName : `${line.productName} (${line.variantLabel})`

export const itemCount = (order: OrderView) => order.lines.reduce((sum, l) => sum + l.quantity, 0)

export const itemsText = (order: OrderView) => {
  const n = itemCount(order)
  return `${n} ${n === 1 ? 'item' : 'items'}`
}

export const orderCustomer = (order: OrderView) =>
  order.customerName ?? order.contact.name ?? order.contact.phone ?? 'Unknown'

const isCash = (method: string) => /\b(cash|cod)\b/i.test(method)

/** How the customer pays, and what the team still has to do about it. */
export function paymentInfo(order: OrderView) {
  const method = order.paymentMethod?.trim()
  const label = !method
    ? 'Not chosen yet'
    : isCash(method)
      ? 'Cash on delivery'
      : method.replace(/^\w/, (c) => c.toUpperCase())
  const due = formatMoney(order.total - order.amountPaid, order.currency)
  // A parcel that came back has nothing left to collect.
  const closed = order.status === 'cancelled' || Boolean(order.returnedAt)
  const note =
    order.paymentStatus === 'paid'
      ? 'Paid'
      : order.paymentStatus === 'partial'
        ? `${formatMoney(order.amountPaid, order.currency)} paid${closed ? '' : ` · ${due} to collect`}`
        : closed
          ? 'Not paid'
          : order.deposit
            ? order.deposit >= order.total
              ? 'Paid in full first'
              : `${formatMoney(order.deposit, order.currency)} deposit first`
            : !method
              ? 'Ask the customer'
              : isCash(method)
                ? order.askAdvance
                  ? 'Advance asked first'
                  : 'Collect on delivery'
                : 'Not paid yet'
  return {
    label,
    note,
    paid: order.paymentStatus === 'paid',
    partial: order.paymentStatus === 'partial',
    cash: Boolean(method && isCash(method)),
    closed,
  }
}

/** "Jhamsikhel" over "Lalitpur": the first part of the address, and the city. */
export function deliverTo(order: OrderView) {
  const parts = (order.address ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  return { area: parts[0] ?? 'No address yet', city: order.city ?? (parts.length > 1 ? parts.at(-1) : '') ?? '' }
}

/** Day heading for the order list: Today, Yesterday, then the weekday and date. */
export function dayLabel(iso: string) {
  const date = new Date(iso)
  const days = differenceInCalendarDays(new Date(), date)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return format(date, 'EEEE')
  return format(date, 'd MMMM yyyy')
}

/** Prefilled customer message for each action. Staff can edit it, e.g. to write in the customer's language. */
export function defaultMessage(
  action: OrderAction,
  order: OrderView,
  deliveryFee = order.deliveryFee,
  tracking: { courier?: string; trackingNumber?: string; trackingUrl?: string } = {},
) {
  const firstName = orderCustomer(order).split(' ')[0]
  const greeting = firstName && firstName !== 'Unknown' ? `Hi ${firstName}, ` : ''
  if (action === 'confirm') {
    const lines = order.lines.map(
      (l) => `${l.quantity} × ${lineName(l)} – ${formatMoney(l.unitPrice * l.quantity, order.currency)}`,
    )
    return [
      `${greeting}your order #${order.number} is confirmed.`,
      '',
      ...lines,
      ...(order.discount > 0 ? [`Code ${order.discountCode} – −${formatMoney(order.discount, order.currency)}`] : []),
      ...(order.tax > 0 && !order.taxIncluded ? [`Tax – ${formatMoney(order.tax, order.currency)}`] : []),
      ...(deliveryFee > 0 ? [`Delivery – ${formatMoney(deliveryFee, order.currency)}`] : []),
      `Total: ${formatMoney(order.subtotal - order.discount + (order.taxIncluded ? 0 : order.tax) + deliveryFee, order.currency)}`,
      ...(order.address ? ['', `Delivering to: ${order.address}`] : []),
    ].join('\n')
  }
  if (action === 'fulfill') {
    const by = tracking.courier?.trim() ? ` with ${tracking.courier.trim()}` : ''
    return [
      `${greeting}your order #${order.number} is on its way${by}.`,
      ...(tracking.trackingNumber?.trim() ? [`Tracking number: ${tracking.trackingNumber.trim()}`] : []),
      ...(tracking.trackingUrl?.trim() ? [`Track it here: ${tracking.trackingUrl.trim()}`] : []),
      'Thank you for shopping with us!',
    ].join('\n')
  }
  return `${greeting}sorry, your order #${order.number} has been cancelled.`
}
