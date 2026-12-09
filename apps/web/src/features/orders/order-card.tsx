import { formatMoney, type OrderView } from '@harbor/shared'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { ChevronDown, MessageSquare } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'
import { OrderActions } from './order-actions'
import { itemsText, lineName, orderCustomer, orderStage, paymentInfo } from './order-utils'
import { PaymentLine } from './payment-line'
import { StatusPill } from './status-pill'
import { TrackingLine } from './tracking'
import { UnsureDetails } from './unsure-details'

const createdByLabel = { ai: 'AI', user: 'a teammate', contact: 'the customer', system: 'the system' } as const

/**
 * One order in the chat's side panel: a single line (number, status, total, what's left to do), opened for the
 * items, delivery, payment and actions. An order waiting for confirmation starts open, since it needs you.
 */
export function OrderCard({
  order,
  showConversationLink = false,
}: {
  order: OrderView
  showConversationLink?: boolean
}) {
  const [open, setOpen] = useState(order.status === 'pending')
  const closed = order.status === 'cancelled'
  const pay = paymentInfo(order)
  const actionable = order.status === 'pending' || order.status === 'confirmed'

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="group/order rounded-lg border"
      data-status={order.status}
    >
      <CollapsibleTrigger className="flex w-full flex-col gap-1 rounded-lg px-3 py-2.5 text-start hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <span className="flex w-full items-center gap-2">
          <span className="text-[13px] font-semibold tabular-nums">#{order.number}</span>
          <StatusPill status={orderStage(order)} />
          <span
            className={cn(
              'ms-auto whitespace-nowrap tabular-nums',
              closed ? 'text-muted-foreground line-through' : 'font-semibold',
            )}
          >
            {formatMoney(order.total, order.currency)}
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/order:rotate-180" />
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {itemsText(order)} · {pay.paid ? 'Paid' : pay.note}
        </span>
      </CollapsibleTrigger>

      <CollapsibleContent className="CollapsibleContent">
        <div className="flex flex-col gap-3 border-t px-3 pt-2.5 pb-3 text-[13px]">
          <ul className="flex flex-col gap-1">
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

          <dl className="flex flex-col gap-2">
            <Detail label="Deliver to">
              {order.address || <span className="text-muted-foreground">Not given</span>}
              {order.address && orderCustomer(order) && (
                <span className="block text-xs text-muted-foreground">
                  {orderCustomer(order)}
                  {order.phone && ` · ${order.phone}`}
                </span>
              )}
              <UnsureDetails order={order} />
            </Detail>
            <Detail label="Payment">
              <PaymentLine order={order} />
            </Detail>
            {(order.status === 'fulfilled' || order.trackingNumber || order.trackingUrl || order.courier) && (
              <Detail label="Tracking">
                <TrackingLine order={order} />
              </Detail>
            )}
            {order.notes && <Detail label="Notes">{order.notes}</Detail>}
            {order.cancelReason && <Detail label="Reason">{order.cancelReason}</Detail>}
          </dl>

          {actionable && <OrderActions order={order} />}

          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              Placed by {createdByLabel[order.createdBy]}{' '}
              {formatDistanceToNowStrict(new Date(order.createdAt), { addSuffix: true })}
            </span>
            {showConversationLink && order.conversationId ? (
              <Button asChild size="xs" variant="ghost" className="h-6 text-xs">
                <Link to="/inbox/$conversationId" params={{ conversationId: order.conversationId }}>
                  <MessageSquare data-icon="inline-start" />
                  Open chat
                </Link>
              </Button>
            ) : (
              <Link
                to="/orders"
                search={{ status: 'all', order: order.number }}
                className="shrink-0 font-medium text-primary hover:underline"
              >
                View order
              </Link>
            )}
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap">{children}</dd>
    </div>
  )
}
