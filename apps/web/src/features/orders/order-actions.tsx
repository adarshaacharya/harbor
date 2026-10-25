import type { OrderView } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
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
import { type OrderAction, updateOrderStatus } from '@/lib/api'
import { defaultMessage, itemCount } from './order-utils'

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
      <Dialog open={action !== null} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent className="sm:max-w-lg">
          {action && <ActionForm order={order} action={action} onDone={() => setAction(null)} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

const copy = {
  confirm: {
    title: (n: number) => `Confirm order #${n}?`,
    button: 'Confirm order',
    done: 'confirmed',
  },
  fulfill: {
    title: (n: number) => `Mark order #${n} as fulfilled?`,
    button: 'Mark fulfilled',
    done: 'marked fulfilled',
  },
  cancel: {
    title: (n: number) => `Cancel order #${n}?`,
    button: 'Cancel order',
    done: 'cancelled',
  },
} as const

function describe(action: OrderAction, order: OrderView) {
  const items = itemCount(order)
  if (action === 'confirm') return `Takes ${items} ${items === 1 ? 'item' : 'items'} off stock.`
  if (action === 'fulfill') return 'Use this once the order has been sent or handed over.'
  return order.status === 'confirmed' ? 'Its items go back into stock.' : 'Nothing has been taken off stock yet.'
}

function ActionForm({ order, action, onDone }: { order: OrderView; action: OrderAction; onDone: () => void }) {
  const queryClient = useQueryClient()
  const canMessage = Boolean(order.conversationId)
  const [notify, setNotify] = useState(canMessage)
  const [message, setMessage] = useState(() => defaultMessage(action, order))
  const [reason, setReason] = useState('')

  const run = useMutation({
    mutationFn: () =>
      updateOrderStatus(order.id, action, {
        notify: notify && message.trim() ? message.trim() : undefined,
        ...(action === 'cancel' && { reason: reason.trim() || undefined }),
      }),
    onSuccess: () => {
      toast.success(`Order #${order.number} ${copy[action].done}`)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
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
                ? 'Sent in their conversation. Edit it freely, e.g. to write in their language.'
                : 'This order has no conversation, so the customer cannot be messaged from here.'}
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
              onChange={(e) => setMessage(e.target.value)}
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
