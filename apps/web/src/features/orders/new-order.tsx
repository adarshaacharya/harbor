import { type CustomerProfile, createOrderBody, formatMoney, type ProductItem } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Minus, PackagePlus, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldError } from '@/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { contactQuery, createOrder, invalidateConversations, productsQuery, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

type Line = {
  variantId: string
  name: string
  thumb?: string
  price: number
  currency: string
  stock: number
  quantity: number
}

const variantName = (product: ProductItem, label: string) =>
  label === 'Default' ? product.name : `${product.name} (${label})`

function confirmationMessage(firstName: string, lines: Line[], currency: string, deliveryFee: number, address: string) {
  const subtotal = lines.reduce((n, l) => n + l.price * l.quantity, 0)
  return [
    `${firstName ? `Hi ${firstName}, your` : 'Your'} order is confirmed.`,
    '',
    ...lines.map((l) => `${l.quantity} × ${l.name} – ${formatMoney(l.price * l.quantity, currency)}`),
    ...(deliveryFee > 0 ? [`Delivery – ${formatMoney(deliveryFee, currency)}`] : []),
    `Total: ${formatMoney(subtotal + deliveryFee, currency)}`,
    ...(address ? ['', `Delivering to: ${address}`] : []),
  ].join('\n')
}

/** A teammate takes an order by hand: from a chat, or for a customer who called or walked in. */
export function NewOrderDialog({
  contactId,
  conversationId,
  pendingNumber,
  open,
  onOpenChange,
}: {
  contactId: string
  conversationId: string | null
  /** The chat's order already awaiting approval; a chat can only have one. */
  pendingNumber?: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        {open && (
          <LoadedForm
            contactId={contactId}
            conversationId={conversationId}
            pendingNumber={pendingNumber}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

type FormProps = { contactId: string; conversationId: string | null; pendingNumber?: number; onDone: () => void }

/** Waits for the profile so the delivery fields start filled in. */
function LoadedForm(props: FormProps) {
  const { data: profile } = useQuery(contactQuery(props.contactId))
  if (!profile) return <Spinner className="m-auto my-16" />
  return <NewOrderForm {...props} profile={profile} />
}

// The server's rules. The charge is typed as text, and the message stays null until edited by hand.
const rules = createOrderBody.shape
const orderForm = z.object({
  lines: z
    .array(
      z.object({
        ...rules.items.element.shape,
        name: z.string(),
        thumb: z.string().optional(),
        price: z.number(),
        currency: z.string(),
        stock: z.number(),
      }),
    )
    .min(1, 'Add the products the customer wants')
    .max(50),
  customerName: rules.customerName.unwrap(),
  phone: rules.phone.unwrap(),
  address: rules.address.unwrap(),
  city: rules.city.unwrap(),
  paymentMethod: rules.paymentMethod.unwrap(),
  notes: rules.notes.unwrap(),
  confirm: rules.confirm,
  fee: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(rules.deliveryFee.unwrap()),
  notify: z.boolean(),
  message: rules.notify.unwrap().nullable(),
})

function NewOrderForm({
  contactId,
  conversationId,
  pendingNumber,
  onDone,
  profile,
}: FormProps & { profile: CustomerProfile }) {
  const queryClient = useQueryClient()
  const { data: products = [] } = useQuery(productsQuery)
  const { data: workspace } = useQuery(workspaceQuery)
  const [picking, setPicking] = useState(false)

  const create = useMutation({
    mutationFn: createOrder,
    onSuccess: (order, body) => {
      toast.success(
        `Order #${order.number} ${body.confirm ? 'confirmed' : 'created, awaiting approval'} · ${formatMoney(order.total, order.currency)}`,
      )
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      invalidateConversations(queryClient)
      onDone()
    },
    // A stock race leaves the order saved but pending; the list should show it.
    onError: () => void queryClient.invalidateQueries({ queryKey: ['orders'] }),
  })
  const form = useAppForm({
    defaultValues: {
      lines: [] as Line[],
      // Delivery details start from the customer profile, which the AI keeps up to date.
      customerName: profile.name ?? '',
      phone: profile.phone ?? '',
      address: profile.attributes.address ?? '',
      city: profile.attributes.city ?? '',
      paymentMethod: '',
      notes: '',
      confirm: true,
      fee: String(workspace?.deliveryFee ?? 0),
      notify: Boolean(conversationId),
      message: null as string | null,
    },
    validators: { onChange: orderForm },
    onSubmit: ({ value }) => {
      const deliveryFee = value.confirm ? Number(value.fee) || 0 : 0
      const message = (value.message ?? messageFor(value, deliveryFee)).trim()
      return create.mutateAsync({
        contactId,
        conversationId,
        items: value.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        customerName: value.customerName.trim() || undefined,
        phone: value.phone.trim() || undefined,
        address: value.address.trim() || undefined,
        city: value.city.trim() || undefined,
        paymentMethod: value.paymentMethod.trim() || undefined,
        notes: value.notes.trim() || undefined,
        confirm: value.confirm,
        ...(value.confirm && { deliveryFee }),
        notify: conversationId && value.notify && message ? message : undefined,
      })
    },
  })
  const values = useStore(form.store, (st) => st.values)
  const submitted = useStore(form.store, (st) => st.submissionAttempts > 0)
  const { lines, confirm } = values

  const currency = lines[0]?.currency ?? workspace?.currency ?? 'USD'
  const subtotal = lines.reduce((n, l) => n + l.price * l.quantity, 0)
  const deliveryFee = confirm ? Number(values.fee) || 0 : 0
  const shopProducts = products.filter((p) => p.active && p.variants.length > 0)
  const invalid = (meta: { isBlurred: boolean; isValid: boolean }) => (meta.isBlurred || submitted) && !meta.isValid

  function messageFor(v: typeof values, fee: number) {
    const lineCurrency = v.lines[0]?.currency ?? workspace?.currency ?? 'USD'
    return confirmationMessage(v.customerName.trim().split(' ')[0] ?? '', v.lines, lineCurrency, fee, v.address.trim())
  }

  function add(product: ProductItem, variant: ProductItem['variants'][number]) {
    setPicking(false)
    const i = lines.findIndex((l) => l.variantId === variant.id)
    if (i >= 0) {
      form.setFieldValue(`lines[${i}].quantity`, Math.min(lines[i].stock, lines[i].quantity + 1))
      return
    }
    form.pushFieldValue('lines', {
      variantId: variant.id,
      name: variantName(product, variant.label),
      thumb: product.images[0],
      price: variant.price,
      currency: product.currency,
      stock: variant.stock,
      quantity: 1,
    })
  }
  const setQuantity = (i: number, quantity: number) =>
    form.setFieldValue(`lines[${i}].quantity`, Math.max(1, Math.min(lines[i].stock, quantity)))

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-6">
        <DialogHeader>
          <DialogTitle>New order{profile.name ? ` for ${profile.name}` : ''}</DialogTitle>
          <DialogDescription>Prices come from your catalogue.</DialogDescription>
        </DialogHeader>
        {pendingNumber !== undefined && (
          <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-[13px] text-warning-foreground">
            This chat already has order #{pendingNumber} awaiting approval. Confirm or cancel it first, or change it by
            asking the AI in the chat.
          </p>
        )}

        <form.Field name="lines" mode="array">
          {(field) => (
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold">Items</h3>
                <Popover open={picking} onOpenChange={setPicking}>
                  <PopoverTrigger asChild>
                    <Button type="button" size="sm" variant="outline">
                      <Plus data-icon="inline-start" />
                      Add item
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-80 p-0">
                    <Command>
                      <CommandInput placeholder="Search products…" className="h-9 text-[13px]" />
                      <CommandList className="max-h-72">
                        <CommandEmpty>No product found.</CommandEmpty>
                        {shopProducts.map((product) => (
                          <CommandGroup key={product.id} heading={product.name}>
                            {product.variants.map((v) => {
                              const otherCurrency = lines.length > 0 && product.currency !== currency
                              const disabled = v.stock <= 0 || otherCurrency
                              return (
                                <CommandItem
                                  key={v.id}
                                  value={`${product.name} ${v.label} ${v.sku ?? ''} ${v.id}`}
                                  disabled={disabled}
                                  onSelect={() => add(product, v)}
                                  className="text-[13px]"
                                >
                                  <span className="flex-1 truncate">
                                    {v.label === 'Default' ? product.name : v.label}
                                  </span>
                                  <span className="text-xs text-muted-foreground tabular-nums">
                                    {v.stock <= 0
                                      ? 'Out of stock'
                                      : otherCurrency
                                        ? product.currency
                                        : `${formatMoney(v.price, product.currency)} · ${v.stock} left`}
                                  </span>
                                </CommandItem>
                              )
                            })}
                          </CommandGroup>
                        ))}
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>

              {field.state.value.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setPicking(true)}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-[13px] text-muted-foreground transition-colors hover:bg-accent',
                    submitted && 'border-destructive text-destructive',
                  )}
                >
                  <PackagePlus className="size-5" />
                  Add the products the customer wants
                </button>
              ) : (
                <ul className="divide-y rounded-lg border text-[13px]">
                  {field.state.value.map((l, i) => (
                    <li key={l.variantId} className="flex items-center gap-3 px-3 py-2">
                      {l.thumb ? (
                        <img src={l.thumb} alt="" className="size-9 shrink-0 rounded-md border object-cover" />
                      ) : (
                        <span className="size-9 shrink-0 rounded-md bg-muted" />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium text-foreground">{l.name}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatMoney(l.price, l.currency)} · {l.stock} in stock
                        </span>
                      </span>
                      <span className="flex items-center rounded-md border">
                        <button
                          type="button"
                          aria-label={`One less ${l.name}`}
                          disabled={l.quantity <= 1}
                          onClick={() => setQuantity(i, l.quantity - 1)}
                          className="flex size-7 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40"
                        >
                          <Minus className="size-3" />
                        </button>
                        <input
                          aria-label={`Quantity of ${l.name}`}
                          inputMode="numeric"
                          value={l.quantity}
                          onChange={(e) => setQuantity(i, Number(e.target.value.replace(/\D/g, '')) || 1)}
                          className="h-7 w-8 bg-transparent text-center tabular-nums outline-none"
                        />
                        <button
                          type="button"
                          aria-label={`One more ${l.name}`}
                          disabled={l.quantity >= l.stock}
                          onClick={() => setQuantity(i, l.quantity + 1)}
                          className="flex size-7 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40"
                        >
                          <Plus className="size-3" />
                        </button>
                      </span>
                      <span className="w-24 text-end font-medium tabular-nums">
                        {formatMoney(l.price * l.quantity, l.currency)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${l.name}`}
                        onClick={() => field.removeValue(i)}
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {submitted && field.state.value.length > 0 && !field.state.meta.isValid && (
                <FieldError className="text-[13px]" errors={field.state.meta.errors} />
              )}
            </section>
          )}
        </form.Field>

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
            <form.AppField name="notes">
              {(field) => (
                <field.TextField
                  label="Notes for the team"
                  maxLength={500}
                  placeholder="e.g. Gift wrap, deliver after 5pm"
                  className="sm:col-span-2"
                />
              )}
            </form.AppField>
          </div>
        </section>

        <section className="flex flex-col gap-4 rounded-lg bg-muted/50 p-4">
          <form.AppField name="confirm">
            {(field) => (
              <field.SwitchField
                label="Confirm now"
                description={
                  field.state.value
                    ? 'Takes the items off stock straight away.'
                    : 'Leaves it awaiting approval, like an AI order.'
                }
              />
            )}
          </form.AppField>
          <div className="flex flex-col gap-1.5 text-[13px] tabular-nums">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span>{formatMoney(subtotal, currency)}</span>
            </div>
            {confirm && (
              <form.Field name="fee">
                {(field) => (
                  <>
                    <div className="flex items-center justify-between gap-3 text-muted-foreground">
                      <label htmlFor="no-fee">Delivery charge</label>
                      <span className="flex h-8 w-32 items-center rounded-md border bg-background focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
                        <span className="ps-2.5 text-xs">{currency}</span>
                        <input
                          id="no-fee"
                          inputMode="decimal"
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={(e) => field.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                          aria-invalid={invalid(field.state.meta)}
                          className="h-full min-w-0 flex-1 bg-transparent px-2 text-end text-foreground outline-none"
                        />
                      </span>
                    </div>
                    {invalid(field.state.meta) && (
                      <FieldError className="text-end text-[13px]" errors={field.state.meta.errors} />
                    )}
                  </>
                )}
              </form.Field>
            )}
            <div className="flex justify-between border-t pt-2 font-semibold text-foreground">
              <span>Total</span>
              <span>{formatMoney(subtotal + deliveryFee, currency)}</span>
            </div>
          </div>
        </section>

        {conversationId && confirm && (
          <section className="flex flex-col gap-3">
            <form.AppField name="notify">
              {(field) => (
                <field.SwitchField
                  label="Message the customer"
                  description="Sent in their chat. Edit it freely, e.g. to write in their language."
                />
              )}
            </form.AppField>
            {values.notify && (
              <form.Field name="message">
                {(field) => (
                  <Field data-invalid={invalid(field.state.meta)}>
                    <Textarea
                      aria-label="Message to the customer"
                      value={field.state.value ?? messageFor(values, deliveryFee)}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      aria-invalid={invalid(field.state.meta)}
                      className={cn('min-h-36', lines.length === 0 && 'opacity-60')}
                    />
                    {invalid(field.state.meta) && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                )}
              </form.Field>
            )}
          </section>
        )}

        <form.FormError error={create.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton disabled={pendingNumber !== undefined}>
            {confirm ? 'Create and confirm' : 'Create order'}
          </form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
