import { formatMoney, type OrderLine, type OrderStatus, type OrderView } from '@omni/shared'
import type { OrderAction } from '@/lib/api'

export const statusMeta: Record<OrderStatus, { label: string; variant: 'default' | 'secondary' | 'outline' }> = {
  pending: { label: 'Awaiting approval', variant: 'default' },
  confirmed: { label: 'Confirmed', variant: 'secondary' },
  fulfilled: { label: 'Fulfilled', variant: 'outline' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
}

export const lineName = (line: OrderLine) =>
  line.variantLabel === 'Default' ? line.productName : `${line.productName} (${line.variantLabel})`

export const itemCount = (order: OrderView) => order.lines.reduce((sum, l) => sum + l.quantity, 0)

export const orderCustomer = (order: OrderView) =>
  order.customerName ?? order.contact.name ?? order.contact.phone ?? 'Unknown'

/** Prefilled customer message for each action. Staff can edit it, e.g. to write in the customer's language. */
export function defaultMessage(action: OrderAction, order: OrderView) {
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
      `Total: ${formatMoney(order.total, order.currency)}`,
      ...(order.address ? ['', `Delivering to: ${order.address}`] : []),
    ].join('\n')
  }
  if (action === 'fulfill')
    return `${greeting}your order #${order.number} is on its way. Thank you for shopping with us!`
  return `${greeting}sorry, your order #${order.number} has been cancelled.`
}
