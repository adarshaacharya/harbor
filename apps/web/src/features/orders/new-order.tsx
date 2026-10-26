import { type CustomerProfile, formatMoney, type ProductItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Minus, PackagePlus, Plus, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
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
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { contactQuery, createOrder, invalidateConversations, productsQuery, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

type Line = {
  variantId: string
  name: string
  thumb: string | undefined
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
  const [lines, setLines] = useState<Line[]>([])
  // Delivery details start from the customer profile, which the AI keeps up to date.
  const [name, setName] = useState(profile.name ?? '')
  const [phone, setPhone] = useState(profile.phone ?? '')
  const [address, setAddress] = useState(profile.attributes.address ?? '')
  const [city, setCity] = useState(profile.attributes.city ?? '')
  const [payment, setPayment] = useState('')
  const [notes, setNotes] = useState('')
  const [confirm, setConfirm] = useState(true)
  const [fee, setFee] = useState(String(workspace?.deliveryFee ?? 0))
  const [notify, setNotify] = useState(Boolean(conversationId))
  const [edited, setEdited] = useState<string | null>(null)

  const currency = lines[0]?.currency ?? workspace?.currency ?? 'USD'
  const subtotal = lines.reduce((n, l) => n + l.price * l.quantity, 0)
  const deliveryFee = confirm ? Number(fee) || 0 : 0
  const message =
    edited ?? confirmationMessage(name.trim().split(' ')[0] ?? '', lines, currency, deliveryFee, address.trim())
  const shopProducts = products.filter((p) => p.active && p.variants.length > 0)

  function add(product: ProductItem, variant: ProductItem['variants'][number]) {
    setPicking(false)
    setLines((current) => {
      const existing = current.find((l) => l.variantId === variant.id)
      if (existing) {
        return current.map((l) =>
          l.variantId === variant.id ? { ...l, quantity: Math.min(l.stock, l.quantity + 1) } : l,
        )
      }
      return [
        ...current,
        {
          variantId: variant.id,
          name: variantName(product, variant.label),
          thumb: product.images[0],
          price: variant.price,
          currency: product.currency,
          stock: variant.stock,
          quantity: 1,
        },
      ]
    })
  }
  const setQuantity = (variantId: string, quantity: number) =>
    setLines((current) =>
      current.map((l) =>
        l.variantId === variantId ? { ...l, quantity: Math.max(1, Math.min(l.stock, quantity)) } : l,
      ),
    )

  const create = useMutation({
    mutationFn: () =>
      createOrder({
        contactId,
        conversationId,
        items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        customerName: name.trim() || undefined,
        phone: phone.trim() || undefined,
        address: address.trim() || undefined,
        city: city.trim() || undefined,
        paymentMethod: payment.trim() || undefined,
        notes: notes.trim() || undefined,
        confirm,
        ...(confirm && { deliveryFee }),
        notify: conversationId && notify && message.trim() ? message.trim() : undefined,
      }),
    onSuccess: (order) => {
      toast.success(
        `Order #${order.number} ${confirm ? 'confirmed' : 'created, awaiting approval'} · ${formatMoney(order.total, order.currency)}`,
      )
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      invalidateConversations(queryClient)
      onDone()
    },
    // A stock race leaves the order saved but pending; the list should show it.
    onError: () => void queryClient.invalidateQueries({ queryKey: ['orders'] }),
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6">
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
                            <span className="flex-1 truncate">{v.label === 'Default' ? product.name : v.label}</span>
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

        {lines.length === 0 ? (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-[13px] text-muted-foreground transition-colors hover:bg-accent"
          >
            <PackagePlus className="size-5" />
            Add the products the customer wants
          </button>
        ) : (
          <ul className="divide-y rounded-lg border text-[13px]">
            {lines.map((l) => (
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
                    onClick={() => setQuantity(l.variantId, l.quantity - 1)}
                    className="flex size-7 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40"
                  >
                    <Minus className="size-3" />
                  </button>
                  <input
                    aria-label={`Quantity of ${l.name}`}
                    inputMode="numeric"
                    value={l.quantity}
                    onChange={(e) => setQuantity(l.variantId, Number(e.target.value.replace(/\D/g, '')) || 1)}
                    className="h-7 w-8 bg-transparent text-center tabular-nums outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`One more ${l.name}`}
                    disabled={l.quantity >= l.stock}
                    onClick={() => setQuantity(l.variantId, l.quantity + 1)}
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
                  onClick={() => setLines((current) => current.filter((x) => x.variantId !== l.variantId))}
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-[13px] font-semibold">Delivery</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="no-name">Name</FieldLabel>
            <Input id="no-name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="no-phone">Phone</FieldLabel>
            <Input
              id="no-phone"
              maxLength={40}
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="no-address">Address</FieldLabel>
            <Input id="no-address" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="no-city">City</FieldLabel>
            <Input id="no-city" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="no-payment">Payment</FieldLabel>
            <Input
              id="no-payment"
              maxLength={60}
              placeholder="e.g. Cash on delivery"
              value={payment}
              onChange={(e) => setPayment(e.target.value)}
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="no-notes">Notes for the team</FieldLabel>
            <Input
              id="no-notes"
              maxLength={500}
              placeholder="e.g. Gift wrap, deliver after 5pm"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg bg-muted/50 p-4">
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="no-confirm">Confirm now</FieldLabel>
            <FieldDescription>
              {confirm ? 'Takes the items off stock straight away.' : 'Leaves it awaiting approval, like an AI order.'}
            </FieldDescription>
          </FieldContent>
          <Switch id="no-confirm" checked={confirm} onCheckedChange={setConfirm} />
        </Field>
        <div className="flex flex-col gap-1.5 text-[13px] tabular-nums">
          <div className="flex justify-between text-muted-foreground">
            <span>Subtotal</span>
            <span>{formatMoney(subtotal, currency)}</span>
          </div>
          {confirm && (
            <div className="flex items-center justify-between gap-3 text-muted-foreground">
              <label htmlFor="no-fee">Delivery charge</label>
              <span className="flex h-8 w-32 items-center rounded-md border bg-background focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
                <span className="ps-2.5 text-xs">{currency}</span>
                <input
                  id="no-fee"
                  inputMode="decimal"
                  value={fee}
                  onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ''))}
                  className="h-full min-w-0 flex-1 bg-transparent px-2 text-end text-foreground outline-none"
                />
              </span>
            </div>
          )}
          <div className="flex justify-between border-t pt-2 font-semibold text-foreground">
            <span>Total</span>
            <span>{formatMoney(subtotal + deliveryFee, currency)}</span>
          </div>
        </div>
      </section>

      {conversationId && confirm && (
        <section className="flex flex-col gap-3">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="no-notify">Message the customer</FieldLabel>
              <FieldDescription>Sent in their chat. Edit it freely, e.g. to write in their language.</FieldDescription>
            </FieldContent>
            <Switch id="no-notify" checked={notify} onCheckedChange={setNotify} />
          </Field>
          {notify && (
            <Textarea
              aria-label="Message to the customer"
              value={message}
              onChange={(e) => setEdited(e.target.value)}
              className={cn('min-h-36', lines.length === 0 && 'opacity-60')}
            />
          )}
        </section>
      )}

      {create.error && <p className="text-[13px] text-destructive">{create.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={lines.length === 0 || pendingNumber !== undefined || create.isPending}>
          {create.isPending && <Spinner data-icon="inline-start" />}
          {confirm ? 'Create and confirm' : 'Create order'}
        </Button>
      </DialogFooter>
    </form>
  )
}
