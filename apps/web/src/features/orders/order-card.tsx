import { formatMoney, type OrderView } from '@omni/shared'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { MessageSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import { OrderActions } from './order-actions'
import { lineName, orderCustomer, statusMeta } from './order-utils'

const createdByLabel = { ai: 'AI', user: 'a teammate', contact: 'the customer', system: 'the system' } as const

/** Everything about one order, with its next actions. Used in the inbox side panel and the Orders page. */
export function OrderCard({
  order,
  showConversationLink = false,
}: {
  order: OrderView
  showConversationLink?: boolean
}) {
  const meta = statusMeta[order.status]
  const closed = order.status === 'cancelled'

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3" data-status={order.status}>
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-semibold tabular-nums">#{order.number}</span>
        <Badge variant={meta.variant}>{meta.label}</Badge>
        <span
          className={cn(
            'ms-auto whitespace-nowrap tabular-nums',
            closed ? 'text-muted-foreground line-through' : 'font-semibold',
          )}
        >
          {formatMoney(order.total, order.currency)}
        </span>
      </div>

      <ul className="flex flex-col gap-1 text-[13px]">
        {order.lines.map((line) => (
          <li key={line.id} className="flex gap-2">
            <span className="text-muted-foreground tabular-nums">{line.quantity} ×</span>
            <span className="min-w-0 flex-1">{lineName(line)}</span>
            <span className="whitespace-nowrap text-muted-foreground tabular-nums">
              {formatMoney(line.unitPrice * line.quantity, order.currency)}
            </span>
          </li>
        ))}
      </ul>

      <Separator />

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
        <dt className="text-muted-foreground">Customer</dt>
        <dd>
          {orderCustomer(order)}
          {order.phone && <span className="text-muted-foreground"> · {order.phone}</span>}
        </dd>
        <dt className="text-muted-foreground">Deliver to</dt>
        <dd className="whitespace-pre-wrap">
          {order.address || <span className="text-muted-foreground">Not given</span>}
        </dd>
        {order.paymentMethod && (
          <>
            <dt className="text-muted-foreground">Payment</dt>
            <dd className="first-letter:uppercase">{order.paymentMethod}</dd>
          </>
        )}
        {order.notes && (
          <>
            <dt className="text-muted-foreground">Notes</dt>
            <dd>{order.notes}</dd>
          </>
        )}
        {order.cancelReason && (
          <>
            <dt className="text-muted-foreground">Reason</dt>
            <dd>{order.cancelReason}</dd>
          </>
        )}
      </dl>

      <p className="text-xs text-muted-foreground">
        Placed by {createdByLabel[order.createdBy]}{' '}
        {formatDistanceToNowStrict(new Date(order.createdAt), { addSuffix: true })}
      </p>

      {(order.status === 'pending' || order.status === 'confirmed' || showConversationLink) && (
        <div className="flex flex-wrap items-center gap-2">
          <OrderActions order={order} />
          {showConversationLink && order.conversationId && (
            <Button asChild size="sm" variant="outline" className="ms-auto">
              <Link to="/inbox/$conversationId" params={{ conversationId: order.conversationId }}>
                <MessageSquare data-icon="inline-start" />
                Open chat
              </Link>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
