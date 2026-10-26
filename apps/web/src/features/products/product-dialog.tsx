import { formatMoney, type ProductItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Sparkles, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { createProduct, updateProduct, workspaceQuery } from '@/lib/api'
import { PhotoPicker } from './photo-picker'

type Row = { label: string; sku: string; price: string; stock: string }
const blankRow = (price = ''): Row => ({ label: '', sku: '', price, stock: '0' })

const list = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

/** What the AI will say about the draft, so the owner sees the effect of names, prices and stock. */
function aiPreview(name: string, rows: Row[], currency: string) {
  const valid = rows.filter((r) => r.label.trim() && r.price)
  if (!name.trim() || !valid.length)
    return 'Add a name and at least one variant with a price to see how the AI will describe it.'
  const prices = valid.map((r) => Number(r.price))
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const range =
    min === max ? formatMoney(min, currency) : `${formatMoney(min, currency)} to ${formatMoney(max, currency)}`
  const soldOut = valid.filter((r) => Number(r.stock) === 0).map((r) => r.label.trim())
  const inStock = valid.filter((r) => Number(r.stock) > 0).map((r) => r.label.trim())
  const labels = valid.map((r) => r.label.trim())
  const single = valid.length === 1 && labels[0] === 'Default'
  const intro = single ? `${name.trim()} is ${range}.` : `${name.trim()} comes in ${list(labels)} for ${range}.`
  const out = soldOut.length
    ? ` ${list(soldOut)} ${soldOut.length > 1 ? 'are' : 'is'} sold out right now, so I can offer ${
        inStock.length ? list(inStock) : 'something similar'
      } instead.`
    : ''
  return `“${intro}${out}”`
}

/** Add a product with its variants, or edit an existing product's name, description and photos. */
export function ProductDialog({
  product,
  open,
  onOpenChange,
}: {
  product?: ProductItem
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-3rem)] flex-col gap-0 overflow-hidden p-0 max-sm:top-6 max-sm:max-h-[calc(100svh-1.5rem)] max-sm:translate-y-0 sm:max-w-190">
        {open && <ProductForm key={product?.id ?? 'new'} product={product} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function ProductForm({ product, onDone }: { product?: ProductItem; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: workspace } = useQuery(workspaceQuery)
  const currency = product?.currency ?? workspace?.currency ?? 'USD'
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [images, setImages] = useState<string[]>(product?.images ?? [])
  const [rows, setRows] = useState<Row[]>(
    product
      ? product.variants.map((v) => ({
          label: v.label,
          sku: v.sku ?? '',
          price: String(v.price),
          stock: String(v.stock),
        }))
      : [blankRow(), blankRow(), blankRow()],
  )
  const editing = Boolean(product)
  const valid = rows.filter((r) => r.label.trim() && r.price)
  const units = valid.reduce((n, r) => n + (Number(r.stock) || 0), 0)

  const save = useMutation({
    mutationFn: () =>
      product
        ? updateProduct(product.id, { name: name.trim(), description: description.trim(), images })
        : createProduct({
            name: name.trim(),
            description: description.trim() || undefined,
            currency,
            images,
            variants: valid.map((r) => ({
              label: r.label.trim(),
              sku: r.sku.trim() || undefined,
              price: Number(r.price),
              stock: Number(r.stock) || 0,
            })),
          }),
    onSuccess: (saved) => {
      toast.success(editing ? `Saved ${saved.name}` : `Added ${saved.name} · the AI can offer it now`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      onDone()
    },
  })

  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || (!editing && !valid.length)) return
    save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col text-[13px]">
      <DialogHeader className="border-b px-5.5 pt-4.5 pb-3.5 text-start">
        <DialogTitle className="text-base">{editing ? `Edit ${product?.name}` : 'Add product'}</DialogTitle>
        <DialogDescription>
          {editing
            ? 'Change stock and add variants from the product list.'
            : 'Each variant has its own price and stock, e.g. “Rust / M”.'}
        </DialogDescription>
      </DialogHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5.5 py-4.5">
        <div className="grid gap-5 sm:grid-cols-[220px_minmax(0,1fr)]">
          <PhotoPicker name={name || 'New product'} value={images} onChange={setImages} />
          <div className="flex min-w-0 flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-name" className="font-medium text-foreground">
                Name
              </label>
              <Input
                id="product-name"
                required
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-description" className="font-medium text-foreground">
                Description
              </label>
              <Textarea
                id="product-description"
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <span className="text-xs text-muted-foreground">
                Fabric, fit and care. The AI uses it to match questions like “cotton kurta for summer”.
              </span>
            </div>
            {!editing && (
              <div className="flex flex-col gap-2 rounded-[10px] border border-ai-border bg-ai-soft p-3">
                <span className="flex items-center gap-1.5 font-medium text-ai">
                  <Sparkles className="size-3.5" />
                  How the AI will offer it
                </span>
                <span className="text-pretty text-foreground">{aiPreview(name, rows, currency)}</span>
              </div>
            )}
          </div>
        </div>

        {!editing && (
          <div className="flex flex-col gap-2">
            <span className="flex items-baseline gap-2">
              <span className="font-medium text-foreground">Variants</span>
              <span className="text-xs text-muted-foreground">Prices in {currency}</span>
            </span>
            <div className="overflow-hidden rounded-[10px] border">
              <div className="grid h-8 grid-cols-[minmax(0,1fr)_84px_60px_28px] items-center gap-2 border-b bg-sidebar px-2.5 text-xs text-muted-foreground sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_110px_80px_28px]">
                <span>Label</span>
                <span className="max-sm:hidden">SKU</span>
                <span>Price</span>
                <span>Stock</span>
                <span />
              </div>
              {rows.map((r, i) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows are only appended or removed by position
                  key={i}
                  className="grid grid-cols-[minmax(0,1fr)_84px_60px_28px] items-center gap-2 border-b px-2.5 py-1.5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_110px_80px_28px]"
                >
                  <Input
                    aria-label={`Variant ${i + 1} label`}
                    placeholder={i === 0 ? 'e.g. Rust / M' : ''}
                    value={r.label}
                    onChange={(e) => setRow(i, { label: e.target.value })}
                    className="h-8"
                  />
                  <Input
                    aria-label={`Variant ${i + 1} SKU`}
                    placeholder="Optional"
                    value={r.sku}
                    onChange={(e) => setRow(i, { sku: e.target.value.toUpperCase() })}
                    className="h-8 font-mono text-xs max-sm:hidden"
                  />
                  <Input
                    aria-label={`Variant ${i + 1} price`}
                    inputMode="decimal"
                    value={r.price}
                    onChange={(e) => setRow(i, { price: e.target.value.replace(/[^\d.]/g, '') })}
                    className="h-8 text-end tabular-nums"
                  />
                  <Input
                    aria-label={`Variant ${i + 1} stock`}
                    inputMode="numeric"
                    value={r.stock}
                    onChange={(e) => setRow(i, { stock: e.target.value.replace(/\D/g, '') })}
                    className="h-8 text-end tabular-nums"
                  />
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="size-7"
                    aria-label={`Remove variant ${i + 1}`}
                    disabled={rows.length === 1}
                    onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  >
                    <X />
                  </Button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setRows((rs) => [...rs, blankRow(rs.at(-1)?.price ?? '')])}
                className="flex h-9 w-full items-center gap-1.5 px-3 font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Plus className="size-3.5" />
                Add variant
              </button>
            </div>
            <span className="text-xs text-muted-foreground">
              One option only? Call it “Default” and the AI just quotes the price.
            </span>
          </div>
        )}
        {save.error && <p className="text-destructive">{save.error.message}</p>}
      </div>

      <div className="flex items-center gap-2 border-t px-5.5 py-3">
        <span className="flex-1 text-xs text-muted-foreground">
          {editing
            ? `${product?.variants.length} variants`
            : `${valid.length} ${valid.length === 1 ? 'variant' : 'variants'} · ${units} units`}
        </span>
        <Button type="button" variant="outline" onClick={onDone} className="max-sm:h-11">
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={save.isPending || !name.trim() || (!editing && !valid.length)}
          className="max-sm:h-11"
        >
          {save.isPending && <Spinner data-icon="inline-start" />}
          {editing ? 'Save' : 'Save product'}
        </Button>
      </div>
    </form>
  )
}
