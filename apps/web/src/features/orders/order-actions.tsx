import { formatMoney, type OrderView } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Truck } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { invalidateConversations, type OrderAction, updateOrderStatus, workspaceQuery } from '@/lib/api'
import { defaultMessage, itemsText, orderCustomer } from './order-utils'

/** The buttons that move an order forward, each behind a dialog with an optional customer message. */
export function OrderActions({ order, size = 'sm' }: { order: OrderView; size?: 'sm' | 'xs' }) {
  const [action, setAction] = useState<OrderAction | null>(null)
  if (order.status !== 'pending' && order.status !== 'confirmed') return null

  return (
    <div className="flex flex-wrap gap-2">
      {order.status === 'pending' ? (
        <Button size={size} onClick={() => setAction('confirm')}>
          <Check data-icon="inline-start" />
          Confirm
        </Button>
      ) : (
        <Button size={size} onClick={() => setAction('fulfill')}>
          <Truck data-icon="inline-start" />
          Mark fulfilled
        </Button>
      )}
      <Button size={size} variant="ghost" onClick={() => setAction('cancel')}>
        <Ban data-icon="inline-start" />
        Cancel
      </Button>
      <OrderActionDialog order={order} action={action} onClose={() => setAction(null)} />
    </div>
  )
}

/** Confirm, fulfil or cancel one order, with the message the customer will get. */
export function OrderActionDialog({
  order,
  action,
  onClose,
}: {
  order: OrderView
  action: OrderAction | null
  onClose: () => void
}) {
  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {action && <ActionForm key={`${order.id}-${action}`} order={order} action={action} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

const copy = {
  confirm: { title: (n: number) => `Confirm order #${n}?`, button: 'Confirm order', done: 'confirmed' },
  fulfill: {
    title: (n: number) => `Mark order #${n} as fulfilled?`,
    button: 'Mark fulfilled',
    done: 'marked fulfilled',
  },
  cancel: { title: (n: number) => `Cancel order #${n}?`, button: 'Cancel order', done: 'cancelled' },
} as const

function describe(action: OrderAction, order: OrderView) {
  if (action === 'confirm') return `Takes ${itemsText(order)} off stock.`
  if (action === 'fulfill') return 'Use this once the order is with the courier or handed over.'
  return order.status === 'confirmed' ? 'Its items go back into stock.' : 'Nothing has been taken off stock yet.'
}

function ActionForm({ order, action, onDone }: { order: OrderView; action: OrderAction; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: workspace } = useQuery(workspaceQuery)
  const canMessage = Boolean(order.conversationId)
  const [notify, setNotify] = useState(canMessage)
  // A pending order starts with the shop's usual delivery charge unless one was already set.
  const [fee, setFee] = useState(() => String(order.deliveryFee || workspace?.deliveryFee || 0))
  // The message follows the delivery charge until the teammate edits it by hand.
  const [edited, setEdited] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const deliveryFee = Number(fee) || 0
  const message = edited ?? defaultMessage(action, order, deliveryFee)

  const run = useMutation({
    mutationFn: () =>
      updateOrderStatus(order.id, action, {
        notify: notify && message.trim() ? message.trim() : undefined,
        ...(action === 'cancel' && { reason: reason.trim() || undefined }),
        ...(action === 'confirm' && { deliveryFee }),
      }),
    onSuccess: () => {
      const first = orderCustomer(order).split(' ')[0]
      toast.success(
        action === 'confirm'
          ? `#${order.number} confirmed · ${itemsText(order)} off stock${notify ? ` · ${first} messaged` : ''}`
          : `Order #${order.number} ${copy[action].done}`,
      )
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      invalidateConversations(queryClient)
      onDone()
    },
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    run.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
      <DialogHeader>
        <DialogTitle>{copy[action].title(order.number)}</DialogTitle>
        <DialogDescription>{describe(action, order)}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        {action === 'confirm' && (
          <Field>
            <FieldLabel htmlFor="o-fee">Delivery charge</FieldLabel>
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-40 items-center rounded-md border focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
                <span className="ps-3 text-[13px] text-muted-foreground">{order.currency}</span>
                <input
                  id="o-fee"
                  inputMode="decimal"
                  value={fee}
                  onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ''))}
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm tabular-nums outline-none"
                />
              </div>
              <span className="text-[13px] text-muted-foreground">
                Total{' '}
                <span className="font-semibold text-foreground tabular-nums">
                  {formatMoney(order.subtotal + deliveryFee, order.currency)}
                </span>
              </span>
            </div>
          </Field>
        )}
        {action === 'cancel' && (
          <Field>
            <FieldLabel htmlFor="o-reason">Reason</FieldLabel>
            <Input
              id="o-reason"
              placeholder="e.g. Out of stock, customer asked to cancel"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <FieldDescription>For your team. The AI can tell the customer if they ask.</FieldDescription>
          </Field>
        )}
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="o-notify">Message the customer</FieldLabel>
            <FieldDescription>
              {canMessage
                ? 'Sent in their chat. Edit it freely, e.g. to write in their language.'
                : 'This order has no chat, so the customer cannot be messaged from here.'}
            </FieldDescription>
          </FieldContent>
          <Switch id="o-notify" checked={notify} disabled={!canMessage} onCheckedChange={setNotify} />
        </Field>
        {notify && (
          <Field>
            <Textarea
              aria-label="Message to the customer"
              rows={action === 'confirm' ? 8 : 3}
              value={message}
              onChange={(e) => setEdited(e.target.value)}
            />
          </Field>
        )}
      </FieldGroup>
      {run.error && <p className="text-sm text-destructive">{run.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Back
        </Button>
        <Button type="submit" variant={action === 'cancel' ? 'destructive' : 'default'} disabled={run.isPending}>
          {run.isPending && <Spinner data-icon="inline-start" />}
          {copy[action].button}
        </Button>
      </DialogFooter>
    </form>
  )
}
