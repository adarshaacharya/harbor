import { formatMoney, type ProductItem } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { Minus, PackagePlus, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { productsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/** One item on an order being written by hand. */
export type ItemLine = {
  variantId: string
  name: string
  thumb?: string
  price: number
  currency: string
  /** How many can be ordered: what's in stock, plus what a confirmed order already holds. */
  stock: number
  /** Takes pre-orders when sold out, so it isn't held to stock. */
  preorder: boolean
  quantity: number
}

export const variantName = (product: ProductItem, label: string) =>
  label === 'Default' ? product.name : `${product.name} (${label})`

const MAX_QUANTITY = 999
const most = (l: ItemLine) => (l.preorder ? MAX_QUANTITY : Math.max(l.stock, 1))

/** The line for a catalogue size, as the picker adds it. */
export function lineFor(product: ProductItem, variant: ProductItem['variants'][number], quantity = 1): ItemLine {
  return {
    variantId: variant.id,
    name: variantName(product, variant.label),
    thumb: product.images[0],
    price: variant.price,
    currency: product.currency,
    stock: variant.stock,
    preorder: product.preorderDays !== null,
    quantity,
  }
}

/**
 * The items of an order written by hand: a product picker and a list with quantities. Prices shown are the
 * catalogue's; the server works out the real ones.
 */
export function ItemLines({
  lines,
  onChange,
  showError,
}: {
  lines: ItemLine[]
  onChange: (lines: ItemLine[]) => void
  /** No items yet after a save attempt. */
  showError: boolean
}) {
  const { data: products = [] } = useQuery(productsQuery)
  const [picking, setPicking] = useState(false)
  const currency = lines[0]?.currency
  const shopProducts = products.filter((p) => p.active && p.variants.length > 0)

  function add(product: ProductItem, variant: ProductItem['variants'][number]) {
    setPicking(false)
    const i = lines.findIndex((l) => l.variantId === variant.id)
    if (i >= 0) return setQuantity(i, (lines[i]?.quantity ?? 0) + 1)
    onChange([...lines, lineFor(product, variant)])
  }
  const setQuantity = (i: number, quantity: number) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, quantity: Math.max(1, Math.min(most(l), quantity)) } : l)))

  return (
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
                      const otherCurrency = currency !== undefined && product.currency !== currency
                      const soldOut = v.stock <= 0 && product.preorderDays === null
                      return (
                        <CommandItem
                          key={v.id}
                          value={`${product.name} ${v.label} ${v.sku ?? ''} ${v.id}`}
                          disabled={soldOut || otherCurrency}
                          onSelect={() => add(product, v)}
                          className="text-[13px]"
                        >
                          <span className="flex-1 truncate">{v.label === 'Default' ? product.name : v.label}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {soldOut
                              ? 'Out of stock'
                              : otherCurrency
                                ? product.currency
                                : `${formatMoney(v.price, product.currency)} · ${
                                    v.stock > 0 ? `${v.stock} left` : 'pre-order'
                                  }`}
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
          className={cn(
            'flex flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-[13px] text-muted-foreground transition-colors hover:bg-accent',
            showError && 'border-destructive text-destructive',
          )}
        >
          <PackagePlus className="size-5" />
          Add the products the customer wants
        </button>
      ) : (
        <ul className="divide-y rounded-lg border text-[13px]">
          {lines.map((l, i) => (
            <li key={l.variantId} className="flex items-center gap-3 px-3 py-2">
              {l.thumb ? (
                <img src={l.thumb} alt="" className="size-9 shrink-0 rounded-md border object-cover" />
              ) : (
                <span className="size-9 shrink-0 rounded-md bg-muted" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-foreground">{l.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatMoney(l.price, l.currency)} · {l.stock > 0 ? `${l.stock} in stock` : 'pre-order'}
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
                  disabled={l.quantity >= most(l)}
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
                onClick={() => onChange(lines.filter((_, j) => j !== i))}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
