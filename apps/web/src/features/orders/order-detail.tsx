import { type CodCheck, formatMoney, type OrderEvent, type OrderView } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { format, isToday } from 'date-fns'
import {
  Banknote,
  Check,
  MapPin,
  MessageSquare,
  Pencil,
  ReceiptText,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  Truck,
  X,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ContactAvatar } from '@/features/inbox/channel'
import { ProductThumb } from '@/features/products/product-thumb'
import { useAbility } from '@/hooks/use-ability'
import { type OrderAction, orderInvoiceUrl, orderProfitQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { EditOrderDialog } from './edit-order'
import { OrderTags } from './order-tags'
import { itemsText, orderCustomer, orderStage } from './order-utils'
import { DeliveryOutcome } from './outcome'
import { PaymentLine } from './payment-line'
import { StatusPill } from './status-pill'
import { TrackingLine } from './tracking'
import { UnsureDetails } from './unsure-details'

const LOW_AFTER = 2

const clock = (iso: string) => format(new Date(iso), isToday(new Date(iso)) ? 'h:mm a' : 'd MMM, h:mm a').toLowerCase()

type Step = {
  key: string
  text: string
  time?: string
  ai?: boolean
  now?: boolean
  quote?: string | null
  /** What the shop said that `quote` answers: the recap the customer agreed to. */
  asked?: string | null
}

/** Turns the stored events into the timeline the team reads, newest last. */
function historySteps(order: OrderView): Step[] {
  const first = orderCustomer(order).split(' ')[0]
  const who = (e: OrderEvent) => e.actorName ?? 'a teammate'
  const steps: Step[] = order.history.flatMap((e): Step[] => {
    const time = clock(e.createdAt)
    const quote: Step[] = e.quote
      ? [{ key: `${e.id}-q`, text: `${first} confirmed in chat`, time, quote: e.quote, asked: e.asked }]
      : []
    switch (e.kind) {
      case 'placed':
        return e.actorType === 'ai'
          ? [...quote, { key: e.id, ai: true, time, text: 'Placed the order for you to confirm' }]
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
        // The payment provider confirmed it: nobody on the team marked it.
        return [
          {
            key: e.id,
            time,
            text:
              e.actorType === 'system' ? `Paid online${e.detail ? ` · ${e.detail}` : ''}` : `Marked paid by ${who(e)}`,
          },
        ]
      case 'fulfilled':
        return [{ key: e.id, time, text: `Marked shipped by ${who(e)}` }]
      case 'cancelled':
        return [{ key: e.id, time, text: `Cancelled by ${who(e)}${e.detail ? ` · ${e.detail}` : ''}` }]
      case 'delivered':
        return [
          {
            key: e.id,
            time,
            text:
              e.actorType === 'ai'
                ? `Delivered · ${e.quote ?? 'the customer said so'}`
                : `Marked delivered by ${who(e)}`,
          },
        ]
      case 'customer_confirmed':
        return [{ key: e.id, time, text: `${first} confirmed the delivery details`, quote: e.quote, asked: e.asked }]
      case 'out_for_delivery':
        return [{ key: e.id, time, text: `Out for delivery${e.detail ? ` · ${e.detail}` : ''}` }]
      case 'late':
        return [{ key: e.id, time, text: `Running late${e.detail ? ` · ${e.detail}` : ''}` }]
      case 'pay_by':
        return [
          {
            key: e.id,
            time,
            ai: e.actorType === 'ai',
            text: e.detail
              ? `${e.actorType === 'ai' ? `${first} promised to pay by` : `Pay by set by ${who(e)} for`} ${format(new Date(`${e.detail}T00:00`), 'EEE d MMM')}`
              : `Pay-by day removed by ${who(e)}`,
            quote: e.quote,
          },
        ]
      case 'attempt_failed':
        return [{ key: e.id, time, text: `Not delivered yet${e.detail ? ` · ${e.detail}` : ''}` }]
      case 'returned':
        return [
          {
            key: e.id,
            time,
            text: `Came back${e.actorType === 'ai' ? '' : `, marked by ${who(e)}`}${e.detail ? ` · ${e.detail}` : ''}`,
          },
        ]
      default:
        return []
    }
  })
  if (order.status === 'pending') steps.push({ key: 'now', now: true, text: 'Waiting for you to confirm' })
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

/** What the shop's past orders say about an open cash-on-delivery order: reasons for care first, then for trust. */
function CodChecks({ order }: { order: OrderView }) {
  const care = order.codChecks.filter((c) => c.kind === 'care')
  const trust = order.codChecks.filter((c) => c.kind === 'trust')
  if (!care.length && !trust.length) return null
  const Icon = care.length ? ShieldAlert : ShieldCheck
  return (
    <>
      <Icon className={cn('mt-0.5 size-3.5', care.length ? 'text-warning-foreground' : 'text-muted-foreground')} />
      <span className="flex flex-col gap-0.5">
        {care.map((c) => (
          <span key={c.text} className="text-warning-foreground">
            <CheckText check={c} contactId={order.contact.id} />
          </span>
        ))}
        {trust.map((c) => (
          <span key={c.text} className="text-muted-foreground">
            {c.text}
          </span>
        ))}
      </span>
    </>
  )
}

/** A check about the buyer's other orders opens them: the one order, or the customer with all of theirs. */
function CheckText({ check, contactId }: { check: CodCheck; contactId: string }) {
  const [only, ...more] = check.orders ?? []
  if (only === undefined) return check.text
  const link = 'underline-offset-2 hover:underline'
  return more.length ? (
    <Link to="/customers" search={{ segment: 'all', customer: contactId }} className={link}>
      {check.text}
    </Link>
  ) : (
    <Link to="/orders" search={{ status: 'all', order: only }} className={link}>
      {check.text}
    </Link>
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
  const ability = useAbility()
  const canUpdate = ability.can('update', 'Order')
  const seesMoney = ability.can('read', 'Money')
  const name = orderCustomer(order)
  const cancelled = order.status === 'cancelled'
  const [editing, setEditing] = useState(false)

  return (
    <div className="flex h-full min-h-0 flex-col text-[13px]">
      <header className={cn('flex flex-col gap-1 border-b px-5 pt-4 pb-3.5', phone && 'px-4.5 pt-2.5')}>
        {phone && <span className="mb-2 h-1 w-9 self-center rounded-full bg-input" aria-hidden="true" />}
        <div className="flex items-center gap-2.5">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground tabular-nums">#{order.number}</h2>
          <StatusPill status={orderStage(order)} />
          <span
            className={cn(
              'ms-auto text-[15px] font-semibold text-foreground tabular-nums',
              cancelled && 'text-muted-foreground line-through',
            )}
          >
            {formatMoney(order.total, order.currency)}
          </span>
          {canUpdate && !cancelled && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Edit order"
              title={order.cantChange ?? 'Edit order'}
              disabled={Boolean(order.cantChange)}
              onClick={() => setEditing(true)}
            >
              <Pencil />
            </Button>
          )}
          {!cancelled && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Invoice"
              title="Invoice"
              onClick={() => openInvoice(order.id)}
            >
              <ReceiptText />
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={onClose}
            aria-label="Close panel"
            title="Close panel"
            className="-me-1.5"
          >
            <X />
          </Button>
        </div>
      </header>
      {canUpdate && <EditOrderDialog order={order} open={editing} onOpenChange={setEditing} />}

      <div className="flex min-h-0 flex-1 flex-col gap-5.5 overflow-y-auto px-5 pt-4.5 pb-6">
        <OrderTags order={order} canEdit={canUpdate} />
        <Section label="Items">
          {order.lines.map((line) => {
            const left = line.stock
            let note = 'Taken off stock'
            let tone = 'text-muted-foreground'
            if (cancelled) note = 'Not taken off stock'
            else if (line.preorder) {
              note = 'Pre-order: made or arriving later, not from stock'
              tone = 'text-ai'
            } else if (order.status === 'pending') {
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
            {order.discount > 0 && (
              <>
                <dt className="text-muted-foreground">Code {order.discountCode}</dt>
                <dd className="text-end">−{formatMoney(order.discount, order.currency)}</dd>
              </>
            )}
            {order.tax > 0 && (
              <>
                <dt className="text-muted-foreground">Tax{order.taxIncluded ? ' (included)' : ''}</dt>
                <dd className="text-end">{formatMoney(order.tax, order.currency)}</dd>
              </>
            )}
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
            {seesMoney && !cancelled && <ProfitRow order={order} />}
          </dl>
        </Section>

        <Section label="Deliver to">
          <div className="flex items-center gap-2.5">
            <ContactAvatar name={name} channel={order.channel ?? undefined} />
            <div className="flex min-w-0 flex-1 flex-col">
              <Link
                to="/customers"
                search={{ segment: 'all', customer: order.contact.id }}
                className="truncate font-medium text-foreground hover:underline"
              >
                {name}
              </Link>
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
              <UnsureDetails order={order} />
            </span>
            <Banknote className="mt-0.5 size-3.5 text-muted-foreground" />
            <PaymentLine order={order} />
            <CodChecks order={order} />
            {(order.status === 'fulfilled' || order.trackingNumber || order.trackingUrl || order.courier) && (
              <>
                <Truck className="mt-0.5 size-3.5 text-muted-foreground" />
                <TrackingLine order={order} />
              </>
            )}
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
                    s.now ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                  )}
                >
                  <span className="size-1.5 rounded-full bg-current" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex gap-2">
                    <span className={cn('flex-1', s.now ? 'font-medium text-primary' : 'text-foreground')}>
                      {s.ai ? `AI · ${s.text}` : s.text}
                    </span>
                    {s.time && <span className="text-xs whitespace-nowrap text-muted-foreground">{s.time}</span>}
                  </div>
                  {s.quote && s.asked && (
                    <span className="max-w-[85%] self-end rounded-[10px_10px_3px_10px] border px-2.5 py-1.5 whitespace-pre-line text-muted-foreground">
                      {s.asked}
                    </span>
                  )}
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

      {canUpdate && orderStage(order) === 'fulfilled' && (
        <footer className={cn('flex items-center justify-end gap-2 border-t px-5 py-3', phone && 'px-4 pb-5')}>
          <DeliveryOutcome order={order} phone={phone} />
        </footer>
      )}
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
              Mark shipped
            </Button>
          )}
        </footer>
      )}
    </div>
  )
}

/** Opens the order's invoice page in a new tab (opened first, so the browser doesn't block it as a pop-up). */
async function openInvoice(orderId: string) {
  const tab = window.open('', '_blank')
  try {
    const { url } = await orderInvoiceUrl(orderId)
    if (tab) tab.location.href = url
    else window.location.href = url
  } catch {
    tab?.close()
  }
}

/** What the order made after what its items cost the shop; says what's missing while an item has no cost. */
function ProfitRow({ order }: { order: OrderView }) {
  const { data } = useQuery(orderProfitQuery(order.id))
  if (!data) return null
  return (
    <>
      <dt className="text-muted-foreground">Profit</dt>
      <dd className="text-end">
        {data.profit === null ? (
          <span className="text-muted-foreground">
            No cost on {data.uncosted} {data.uncosted === 1 ? 'item' : 'items'}
          </span>
        ) : (
          <span className={cn(data.profit < 0 && 'text-destructive')}>{formatMoney(data.profit, order.currency)}</span>
        )}
      </dd>
    </>
  )
}
