import {
  formatMoney,
  type OrderChangeBody,
  type OrderChangePlan,
  type OrderView,
  orderChangeBody,
  type ProductItem,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
import { FieldError } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { changeOrder, invalidateConversations, previewOrderChange, productsQuery } from '@/lib/api'
import { type ItemLine, ItemLines, lineFor } from './item-lines'

/**
 * A teammate fixes an order not yet sent: its items, delivery details and delivery charge. They see what changes
 * (worked out on the server, prices from the catalogue) and what it means for money already paid, then save.
 */
export function EditOrderDialog({
  order,
  open,
  onOpenChange,
}: {
  order: OrderView
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        {open && <LoadedForm order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function LoadedForm({ order, onDone }: { order: OrderView; onDone: () => void }) {
  const { data: products } = useQuery(productsQuery)
  if (!products) return <Spinner className="m-auto my-16" />
  return <EditOrderForm order={order} products={products} onDone={onDone} />
}

/** The order's items as editable lines; null when one has left the catalogue, so items can't be changed here. */
function linesOf(order: OrderView, products: ProductItem[]): ItemLine[] | null {
  const lines: ItemLine[] = []
  for (const l of order.lines) {
    const product = products.find((p) => p.variants.some((v) => v.id === l.variantId))
    const variant = product?.variants.find((v) => v.id === l.variantId)
    if (!product || !variant) return null
    const line = lineFor(product, variant, l.quantity)
    // A confirmed order already holds its items, so they count as available to it.
    const held = order.status === 'confirmed' && !l.preorder ? l.quantity : 0
    lines.push({ ...line, price: l.unitPrice, stock: variant.stock + held })
  }
  return lines
}

const sameItems = (a: ItemLine[], b: ItemLine[]) =>
  a.length === b.length && a.every((l) => b.some((m) => m.variantId === l.variantId && m.quantity === l.quantity))

const rules = orderChangeBody.shape
const editForm = z.object({
  lines: z.array(z.custom<ItemLine>()).min(1, 'Add the products the customer wants'),
  customerName: z.string().max(200),
  phone: z.string().max(40),
  address: z.string().max(300),
  city: z.string().max(80),
  paymentMethod: z.string().max(60),
  fee: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(rules.deliveryFee.unwrap()),
})
type Values = z.input<typeof editForm>

function EditOrderForm({ order, products, onDone }: { order: OrderView; products: ProductItem[]; onDone: () => void }) {
  const queryClient = useQueryClient()
  const startLines = linesOf(order, products)
  const [review, setReview] = useState<{ body: OrderChangeBody; plan: OrderChangePlan } | null>(null)
  const start: Values = {
    lines: startLines ?? [],
    customerName: order.customerName ?? '',
    phone: order.phone ?? '',
    address: order.address ?? '',
    city: order.city ?? '',
    paymentMethod: order.paymentMethod ?? '',
    fee: String(order.deliveryFee),
  }

  /** Only what the teammate changed, so the history reads right and nothing else is touched. */
  function changesIn(v: Values): OrderChangeBody {
    const body: OrderChangeBody = {}
    if (startLines && !sameItems(v.lines, startLines))
      body.items = v.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }))
    for (const key of ['customerName', 'phone', 'address', 'city', 'paymentMethod'] as const) {
      const now = v[key].trim()
      if (now && now !== (start[key] ?? '').trim()) body[key] = now
    }
    const fee = Number(v.fee) || 0
    if (fee !== order.deliveryFee) body.deliveryFee = fee
    return body
  }

  const preview = useMutation({
    mutationFn: (body: OrderChangeBody) => previewOrderChange(order.id, body),
    onSuccess: (plan, body) => setReview({ body, plan }),
  })
  const save = useMutation({
    mutationFn: (body: OrderChangeBody) => changeOrder(order.id, body),
    onSuccess: (saved) => {
      toast.success(`Order #${saved.number} changed · ${formatMoney(saved.total, saved.currency)}`)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      invalidateConversations(queryClient)
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: start,
    validators: { onChange: editForm },
    onSubmit: ({ value }) => preview.mutateAsync(changesIn(value)),
  })
  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const changed = Object.keys(changesIn(values)).length > 0
  const money = (n: number) => formatMoney(n, order.currency)

  if (review) {
    const { plan } = review
    return (
      <div className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>Change order #{order.number}?</DialogTitle>
          <DialogDescription>Prices come from your catalogue.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-1.5 rounded-lg border px-4 py-3 text-[13px]">
          {plan.changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        {plan.refundOwed > 0 && (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-[13px] text-warning-foreground">
            They paid {money(plan.refundOwed)} more than the new total. Refund it from the order once saved.
          </p>
        )}
        {plan.balanceDue > 0 && (
          <p className="text-[13px] text-muted-foreground">{money(plan.balanceDue)} still to pay.</p>
        )}
        {save.error && <p className="text-[13px] text-destructive">{save.error.message}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setReview(null)} disabled={save.isPending}>
            Back
          </Button>
          <Button type="button" onClick={() => save.mutate(review.body)} disabled={save.isPending}>
            {save.isPending && <Spinner data-icon="inline-start" />}
            Save changes
          </Button>
        </DialogFooter>
      </div>
    )
  }

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>Edit order #{order.number}</DialogTitle>
          <DialogDescription>Prices come from your catalogue.</DialogDescription>
        </DialogHeader>

        {startLines ? (
          <form.Field name="lines">
            {(field) => (
              <div className="flex flex-col gap-2.5">
                <ItemLines
                  lines={field.state.value}
                  onChange={field.handleChange}
                  showError={submitted && field.state.value.length === 0}
                />
                {submitted && field.state.value.length > 0 && !field.state.meta.isValid && (
                  <FieldError className="text-[13px]" errors={field.state.meta.errors} />
                )}
              </div>
            )}
          </form.Field>
        ) : (
          <p className="text-[13px] text-muted-foreground">
            An item left your catalogue, so the items can’t be changed here.
          </p>
        )}

        <section className="flex flex-col gap-3">
          <h3 className="text-[13px] font-semibold">Delivery</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <form.AppField name="customerName">
              {(field) => <field.TextField label="Name" maxLength={200} />}
            </form.AppField>
            <form.AppField name="phone">
              {(field) => <field.TextField label="Phone" maxLength={40} inputMode="tel" />}
            </form.AppField>
            <form.AppField name="address">
              {(field) => <field.TextField label="Address" maxLength={300} className="sm:col-span-2" />}
            </form.AppField>
            <form.AppField name="city">{(field) => <field.TextField label="City" maxLength={80} />}</form.AppField>
            <form.AppField name="paymentMethod">
              {(field) => <field.TextField label="Payment" maxLength={60} placeholder="e.g. Cash on delivery" />}
            </form.AppField>
            <form.AppField name="fee">
              {(field) => (
                <field.TextField label={`Delivery charge (${order.currency})`} inputMode="decimal" maxLength={10} />
              )}
            </form.AppField>
          </div>
        </section>

        <form.FormError error={preview.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton disabled={!changed}>Review changes</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
