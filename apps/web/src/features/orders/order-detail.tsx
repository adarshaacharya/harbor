import { formatMoney, type OrderEvent, type OrderView } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, isToday } from 'date-fns'
import { Banknote, Check, MapPin, MessageSquare, Sparkles, StickyNote, Truck, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ContactAvatar } from '@/features/inbox/channel'
import { ProductThumb } from '@/features/products/product-thumb'
import { useAbility } from '@/hooks/use-ability'
import { invalidateConversations, markOrderPaid, type OrderAction, sendPaymentLink } from '@/lib/api'
import { cn } from '@/lib/utils'
import { itemsText, orderCustomer, paymentInfo } from './order-utils'
import { StatusPill } from './status-pill'

const LOW_AFTER = 2

const clock = (iso: string) => format(new Date(iso), isToday(new Date(iso)) ? 'h:mm a' : 'd MMM, h:mm a').toLowerCase()

type Step = { key: string; text: string; time?: string; ai?: boolean; now?: boolean; quote?: string | null }

/** Turns the stored events into the timeline the team reads, newest last. */
function historySteps(order: OrderView): Step[] {
  const first = orderCustomer(order).split(' ')[0]
  const who = (e: OrderEvent) => e.actorName ?? 'a teammate'
  const steps: Step[] = order.history.flatMap((e): Step[] => {
    const time = clock(e.createdAt)
    const quote: Step[] = e.quote
      ? [{ key: `${e.id}-q`, text: `${first} confirmed in chat`, time, quote: e.quote }]
      : []
    switch (e.kind) {
      case 'placed':
        return e.actorType === 'ai'
          ? [...quote, { key: e.id, ai: true, time, text: 'Placed the order as awaiting approval' }]
          : [{ key: e.id, time, text: `Created by ${who(e)}${e.detail ? ` · ${e.detail}` : ''}` }]
      case 'updated':
        return [
          ...quote,
          {
            key: e.id,
            ai: e.actorType === 'ai',
            time,
            text: `Updated the order${e.detail ? ` · ${e.detail}` : ''}`,
          },
        ]
      case 'confirmed':
        return [{ key: e.id, time, text: `Confirmed by ${who(e)} · items taken off stock` }]
      case 'paid':
        return [{ key: e.id, time, text: `Marked paid by ${who(e)}` }]
      case 'fulfilled':
        return [{ key: e.id, time, text: `Marked fulfilled by ${who(e)}` }]
      case 'cancelled':
        return [{ key: e.id, time, text: `Cancelled by ${who(e)}${e.detail ? ` · ${e.detail}` : ''}` }]
      default:
        return []
    }
  })
  if (order.status === 'pending') steps.push({ key: 'now', now: true, text: 'Waiting for a teammate to confirm' })
  return steps
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      {children}
    </section>
  )
}

/** One order in full: items with stock, delivery, payment and what happened so far. */
export function OrderDetail({
  order,
  onClose,
  onAction,
  phone = false,
}: {
  order: OrderView
  onClose: () => void
  onAction: (action: OrderAction) => void
  phone?: boolean
}) {
  const queryClient = useQueryClient()
  const canUpdate = useAbility().can('update', 'Order')
  const pay = paymentInfo(order)
  const name = orderCustomer(order)
  const cancelled = order.status === 'cancelled'
  const markPaid = useMutation({
    mutationFn: () => markOrderPaid(order.id),
    onSuccess: () => {
      toast.success(`#${order.number} marked paid`)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      invalidateConversations(queryClient)
    },
    onError: (err) => toast.error(err.message),
  })
  const payLink = useMutation({
    mutationFn: () => sendPaymentLink(order.id),
    onSuccess: (r) => {
      if (r.sent) toast.success(`Payment link sent to ${name.split(' ')[0]}`)
      else {
        void navigator.clipboard.writeText(r.url)
        toast.success('No chat for this order, so the link was copied')
      }
      invalidateConversations(queryClient)
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <div className="flex h-full min-h-0 flex-col text-[13px]">
      <header className={cn('flex flex-col gap-1 border-b px-5 pt-4 pb-3.5', phone && 'px-4.5 pt-2.5')}>
        {phone && <span className="mb-2 h-1 w-9 self-center rounded-full bg-input" aria-hidden="true" />}
        <div className="flex items-center gap-2.5">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground tabular-nums">#{order.number}</h2>
          <StatusPill status={order.status} />
          <span
            className={cn(
              'ms-auto text-[15px] font-semibold text-foreground tabular-nums',
              cancelled && 'text-muted-foreground line-through',
            )}
          >
            {formatMoney(order.total, order.currency)}
          </span>
          <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Close order" className="-me-1.5">
            <X />
          </Button>
        </div>
        <p className="text-muted-foreground">
          {name} · {itemsText(order)} · {pay.label}
        </p>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-5.5 overflow-y-auto px-5 pt-4.5 pb-6">
        <Section label="Items">
          {order.lines.map((line) => {
            const left = line.stock
            let note = 'Taken off stock'
            let tone = 'text-muted-foreground'
            if (cancelled) note = 'Not taken off stock'
            else if (order.status === 'pending') {
              if (left === null) {
                note = 'No longer in the catalogue'
                tone = 'text-destructive'
              } else if (left < line.quantity) {
                note = `Only ${left} in stock`
                tone = 'text-destructive'
              } else {
                note = `${left} in stock → ${left - line.quantity} after confirming`
                if (left - line.quantity <= LOW_AFTER) tone = 'text-warning-foreground'
              }
            }
            return (
              <div key={line.id} className="flex items-start gap-3">
                <ProductThumb name={line.productName} src={line.image} className="size-11 rounded-lg" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium text-foreground">{line.productName}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {line.variantLabel !== 'Default' && `${line.variantLabel} · `}
                    {line.quantity} × {formatMoney(line.unitPrice, order.currency)}
                  </span>
                  <span className={cn('text-xs tabular-nums', tone)}>{note}</span>
                </div>
                <span className="whitespace-nowrap tabular-nums">
                  {formatMoney(line.unitPrice * line.quantity, order.currency)}
                </span>
              </div>
            )
          })}
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 border-t pt-2.5 tabular-nums">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="text-end">{formatMoney(order.subtotal, order.currency)}</dd>
            <dt className="text-muted-foreground">Delivery</dt>
            <dd className="text-end">
              {order.status === 'pending' && order.deliveryFee === 0 ? (
                <span className="text-muted-foreground">Set when confirming</span>
              ) : (
                formatMoney(order.deliveryFee, order.currency)
              )}
            </dd>
            <dt className="pt-0.5 font-semibold text-foreground">Total</dt>
            <dd className={cn('pt-0.5 text-end font-semibold text-foreground', cancelled && 'line-through')}>
              {formatMoney(order.total, order.currency)}
            </dd>
          </dl>
        </Section>

        <Section label="Deliver to">
          <div className="flex items-center gap-2.5">
            <ContactAvatar name={name} channel={order.channel ?? undefined} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium text-foreground">{name}</span>
              <span className="text-muted-foreground">{order.phone ?? order.contact.phone ?? 'No phone number'}</span>
            </div>
            {order.conversationId && (
              <Button asChild size="sm" variant="outline">
                <Link to="/inbox/$conversationId" params={{ conversationId: order.conversationId }}>
                  <MessageSquare data-icon="inline-start" />
                  Open chat
                </Link>
              </Button>
            )}
          </div>
          <div className="grid grid-cols-[18px_1fr] gap-x-2.5 gap-y-2">
            <MapPin className="mt-0.5 size-3.5 text-muted-foreground" />
            <span className="text-pretty">
              {order.address ?? <span className="text-muted-foreground">No address yet</span>}
              {order.city && order.address && !order.address.includes(order.city) && `, ${order.city}`}
            </span>
            <Banknote className="mt-0.5 size-3.5 text-muted-foreground" />
            <span className="flex flex-wrap items-center gap-x-1.5">
              {pay.label} ·
              <span className={pay.paid ? 'font-medium text-success-foreground' : 'text-muted-foreground'}>
                {pay.paid && <Check className="me-0.5 inline size-3" />}
                {pay.note}
              </span>
              {!pay.paid && !cancelled && canUpdate && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-6 text-xs"
                  disabled={markPaid.isPending}
                  onClick={() => markPaid.mutate()}
                >
                  Mark paid
                </Button>
              )}
              {!pay.paid && !cancelled && canUpdate && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-6 text-xs"
                  disabled={payLink.isPending}
                  onClick={() => payLink.mutate()}
                >
                  Send payment link
                </Button>
              )}
            </span>
            {order.notes && (
              <>
                <StickyNote className="mt-0.5 size-3.5 text-muted-foreground" />
                <span>{order.notes}</span>
              </>
            )}
            {order.cancelReason && (
              <>
                <X className="mt-0.5 size-3.5 text-muted-foreground" />
                <span>{order.cancelReason}</span>
              </>
            )}
          </div>
        </Section>

        <Section label="History">
          <ol className="relative flex flex-col gap-3.5">
            <span className="absolute inset-y-2 start-[8.5px] w-px bg-border" aria-hidden="true" />
            {historySteps(order).map((s) => (
              <li key={s.key} className="flex items-start gap-2.5">
                <span
                  className={cn(
                    'relative z-1 flex size-4.5 shrink-0 items-center justify-center rounded-full',
                    s.ai
                      ? 'bg-ai-soft text-ai ring-1 ring-ai-border ring-inset'
                      : s.now
                        ? 'bg-primary/10 text-primary'
                        : 'bg-muted text-muted-foreground',
                  )}
                >
                  {s.ai ? <Sparkles className="size-2.5" /> : <span className="size-1.5 rounded-full bg-current" />}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex gap-2">
                    <span
                      className={cn(
                        'flex-1',
                        s.ai ? 'text-ai' : s.now ? 'font-medium text-primary' : 'text-foreground',
                      )}
                    >
                      {s.ai ? `AI · ${s.text}` : s.text}
                    </span>
                    {s.time && <span className="text-xs whitespace-nowrap text-muted-foreground">{s.time}</span>}
                  </div>
                  {s.quote && (
                    <span className="self-start rounded-[10px_10px_10px_3px] bg-muted px-2.5 py-1.5 text-foreground">
                      {s.quote}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Section>
      </div>

      {canUpdate && (order.status === 'pending' || order.status === 'confirmed') && (
        <footer className={cn('flex items-center gap-2 border-t px-5 py-3', phone && 'px-4 pb-5')}>
          {!phone && (
            <span className="flex-1 text-xs text-muted-foreground">
              {order.status === 'pending'
                ? `Takes ${itemsText(order)} off stock${order.conversationId ? ` and messages ${name.split(' ')[0]}` : ''}.`
                : 'Once it is with the courier.'}
            </span>
          )}
          <Button variant="outline" className={cn(phone && 'h-11.5 flex-1')} onClick={() => onAction('cancel')}>
            Cancel order
          </Button>
          {order.status === 'pending' ? (
            <Button className={cn(phone && 'h-11.5 flex-1')} onClick={() => onAction('confirm')}>
              <Check data-icon="inline-start" />
              Confirm order
            </Button>
          ) : (
            <Button className={cn(phone && 'h-11.5 flex-1')} onClick={() => onAction('fulfill')}>
              <Truck data-icon="inline-start" />
              Mark fulfilled
            </Button>
          )}
        </footer>
      )}
    </div>
  )
}
