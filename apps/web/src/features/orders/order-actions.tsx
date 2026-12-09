import {
  type CancelOrderBody,
  type ConfirmOrderBody,
  cancelOrderBody,
  confirmOrderBody,
  type FulfillOrderBody,
  formatMoney,
  type OrderView,
  orderActionBody,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Truck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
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
          Mark shipped
        </Button>
      )}
      <Button size={size} variant="ghost" onClick={() => setAction('cancel')}>
        <Ban data-icon="inline-start" />
        Cancel order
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
    button: 'Mark shipped',
    done: 'marked shipped',
  },
  cancel: { title: (n: number) => `Cancel order #${n}?`, button: 'Cancel order', done: 'cancelled' },
} as const

function describe(action: OrderAction, order: OrderView) {
  if (action === 'confirm') return `Takes ${itemsText(order)} off stock.`
  if (action === 'fulfill') return 'Use this once the order is with the courier or handed over.'
  return order.status === 'confirmed' ? 'Its items go back into stock.' : 'Nothing has been taken off stock yet.'
}

// The server's rules. The charge is typed as text, and the message stays null until edited by hand.
const actionForm = z.object({
  notify: z.boolean(),
  fee: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(confirmOrderBody.shape.deliveryFee.unwrap()),
  message: orderActionBody.shape.notify.unwrap().nullable(),
  reason: cancelOrderBody.shape.reason.unwrap(),
  courier: z.string().max(80),
  trackingNumber: z.string().max(120),
  trackingUrl: z
    .string()
    .max(1000)
    .refine((v) => !v.trim() || /^https?:\/\/\S+$/.test(v.trim()), 'Paste the courier’s tracking link (https://…)'),
})

function ActionForm({ order, action, onDone }: { order: OrderView; action: OrderAction; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: workspace } = useQuery(workspaceQuery)
  const canMessage = Boolean(order.conversationId)

  const run = useMutation({
    mutationFn: (body: CancelOrderBody | ConfirmOrderBody | FulfillOrderBody) =>
      updateOrderStatus(order.id, action, body),
    onSuccess: (_, body) => {
      const first = orderCustomer(order).split(' ')[0]
      toast.success(
        action === 'confirm'
          ? `#${order.number} confirmed · ${itemsText(order)} off stock${body.notify ? ` · ${first} messaged` : ''}`
          : `Order #${order.number} ${copy[action].done}`,
      )
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      invalidateConversations(queryClient)
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      notify: canMessage,
      // The fee the AI picked from the shop's delivery rules (free counts), else the shop's usual charge.
      fee: String(order.deliveryFeeRule ? order.deliveryFee : order.deliveryFee || workspace?.deliveryFee || 0),
      message: null as string | null,
      reason: '',
      courier: order.courier ?? '',
      trackingNumber: order.trackingNumber ?? '',
      trackingUrl: order.trackingUrl ?? '',
    },
    validators: { onChange: actionForm },
    onSubmit: ({ value }) => {
      const deliveryFee = Number(value.fee) || 0
      const tracking = {
        courier: value.courier.trim() || undefined,
        trackingNumber: value.trackingNumber.trim() || undefined,
        trackingUrl: value.trackingUrl.trim() || undefined,
      }
      const message = (value.message ?? defaultMessage(action, order, deliveryFee, tracking)).trim()
      return run.mutateAsync({
        notify: value.notify && message ? message : undefined,
        ...(action === 'cancel' && { reason: value.reason.trim() || undefined }),
        ...(action === 'confirm' && { deliveryFee }),
        ...(action === 'fulfill' && tracking),
      })
    },
  })
  const deliveryFee = Number(useStore(form.store, (s) => s.values.fee)) || 0
  const notify = useStore(form.store, (s) => s.values.notify)
  const tracking = useStore(form.store, (s) => ({
    courier: s.values.courier,
    trackingNumber: s.values.trackingNumber,
    trackingUrl: s.values.trackingUrl,
  }))
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>{copy[action].title(order.number)}</DialogTitle>
          <DialogDescription>{describe(action, order)}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {action === 'confirm' && (
            <form.Field name="fee">
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <FieldLabel htmlFor="o-fee">Delivery charge</FieldLabel>
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-40 items-center rounded-md border focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
                        <span className="ps-3 text-[13px] text-muted-foreground">{order.currency}</span>
                        <input
                          id="o-fee"
                          inputMode="decimal"
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={(e) => field.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                          aria-invalid={invalid}
                          className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm tabular-nums outline-none"
                        />
                      </div>
                      <span className="text-[13px] text-muted-foreground">
                        Total{' '}
                        <span className="font-semibold text-foreground tabular-nums">
                          {formatMoney(
                            order.subtotal - order.discount + (order.taxIncluded ? 0 : order.tax) + deliveryFee,
                            order.currency,
                          )}
                        </span>
                      </span>
                    </div>
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                    {order.deliveryFeeRule && (
                      <span className="text-xs text-muted-foreground">
                        From your delivery rules: {order.deliveryFeeRule}
                      </span>
                    )}
                  </Field>
                )
              }}
            </form.Field>
          )}
          {action === 'fulfill' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <form.AppField name="courier">
                {(field) => <field.TextField label="Courier" placeholder="Optional, e.g. DHL, Pathao" maxLength={80} />}
              </form.AppField>
              <form.AppField name="trackingNumber">
                {(field) => <field.TextField label="Tracking number" placeholder="Optional" maxLength={120} />}
              </form.AppField>
              <form.AppField name="trackingUrl">
                {(field) => (
                  <field.TextField
                    label="Tracking link"
                    className="sm:col-span-2"
                    placeholder="Optional · the courier’s tracking page"
                    description="The AI shares it when the customer asks where their order is."
                  />
                )}
              </form.AppField>
            </div>
          )}
          {action === 'cancel' && (
            <form.AppField name="reason">
              {(field) => (
                <field.TextField
                  label="Reason"
                  placeholder="e.g. Out of stock, customer asked to cancel"
                  description="For your team. The AI can tell the customer if they ask."
                />
              )}
            </form.AppField>
          )}
          <form.AppField name="notify">
            {(field) => (
              <field.SwitchField
                label="Message the customer"
                disabled={!canMessage}
                description={
                  canMessage
                    ? 'Sent in their chat. Edit it freely, e.g. to write in their language.'
                    : 'This order has no chat, so the customer cannot be messaged from here.'
                }
              />
            )}
          </form.AppField>
          {notify && (
            // The message follows the delivery charge until the teammate edits it by hand.
            <form.Field name="message">
              {(field) => {
                const invalid = (field.state.meta.isBlurred || submitted) && !field.state.meta.isValid
                return (
                  <Field data-invalid={invalid}>
                    <Textarea
                      aria-label="Message to the customer"
                      rows={action === 'confirm' ? 8 : action === 'fulfill' ? 5 : 3}
                      value={field.state.value ?? defaultMessage(action, order, deliveryFee, tracking)}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      aria-invalid={invalid}
                    />
                    {invalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )
              }}
            </form.Field>
          )}
        </FieldGroup>
        <form.FormError error={run.error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            Back
          </Button>
          <form.SubmitButton variant={action === 'cancel' ? 'destructive' : 'default'}>
            {copy[action].button}
          </form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
