import { ORDER_FIELD_LABELS, type OrderView } from '@harbor/shared'

/** Details the AI guessed when it placed the order, until the order is on its way. */
export function UnsureDetails({ order }: { order: OrderView }) {
  if (!order.unsure.length || order.status === 'fulfilled' || order.status === 'cancelled') return null
  const names = order.unsure.map((f) => ORDER_FIELD_LABELS[f])
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  return (
    <span className="mt-0.5 block text-xs text-warning-foreground">
      The AI wasn’t sure of the {list}. Check with the customer.
    </span>
  )
}
