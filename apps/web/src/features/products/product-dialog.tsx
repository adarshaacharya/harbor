import { type CreateProductBody, createProductBody, formatMoney, type ProductItem, variantInput } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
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

// The server's rules. Prices and stock are typed as text; rows without a label and price are skipped.
const variantRow = z.object({
  label: z.string().trim().max(80),
  sku: variantInput.shape.sku.unwrap(),
  price: z
    .string()
    .transform((v) => (v === '' ? 0 : Number(v)))
    .pipe(variantInput.shape.price),
  stock: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(variantInput.shape.stock.unwrap()),
})
const productForm = z.object({
  name: createProductBody.shape.name,
  description: createProductBody.shape.description.unwrap(),
  category: createProductBody.shape.category.unwrap(),
  images: createProductBody.shape.images.unwrap(),
  variants: z.array(variantRow),
})
const newProductForm = productForm.extend({
  variants: z
    .array(variantRow)
    .refine((rows) => rows.some((r) => r.label.trim() && r.price), 'Add at least one variant with a price'),
})

function ProductForm({ product, onDone }: { product?: ProductItem; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { data: workspace } = useQuery(workspaceQuery)
  const currency = product?.currency ?? workspace?.currency ?? 'USD'
  const editing = Boolean(product)

  const save = useMutation({
    mutationFn: (body: CreateProductBody) =>
      product
        ? updateProduct(product.id, {
            name: body.name,
            description: body.description ?? '',
            category: body.category ?? '',
            images: body.images,
          })
        : createProduct(body),
    onSuccess: (saved) => {
      toast.success(editing ? `Saved ${saved.name}` : `Added ${saved.name} · the AI can offer it now`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: product?.name ?? '',
      description: product?.description ?? '',
      category: product?.category ?? '',
      images: product?.images ?? [],
      variants: product
        ? product.variants.map((v) => ({
            label: v.label,
            sku: v.sku ?? '',
            price: String(v.price),
            stock: String(v.stock),
          }))
        : [blankRow(), blankRow(), blankRow()],
    },
    validators: { onChange: editing ? productForm : newProductForm },
    onSubmit: ({ value }) =>
      save.mutateAsync({
        name: value.name.trim(),
        description: product ? value.description.trim() : value.description.trim() || undefined,
        category: value.category.trim() || undefined,
        currency,
        images: value.images,
        variants: value.variants
          .filter((r) => r.label.trim() && r.price)
          .map((r) => ({
            label: r.label.trim(),
            sku: r.sku.trim() || undefined,
            price: Number(r.price),
            stock: Number(r.stock) || 0,
          })),
      }),
  })
  const name = useStore(form.store, (s) => s.values.name)
  const rows = useStore(form.store, (s) => s.values.variants)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const valid = rows.filter((r) => r.label.trim() && r.price)
  const units = valid.reduce((n, r) => n + (Number(r.stock) || 0), 0)
  const invalid = (meta: { isBlurred: boolean; isValid: boolean }) => (meta.isBlurred || submitted) && !meta.isValid

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex min-h-0 flex-1 flex-col text-[13px]">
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
            <form.Field name="images">
              {(field) => (
                <PhotoPicker name={name || 'New product'} value={field.state.value} onChange={field.handleChange} />
              )}
            </form.Field>
            <div className="flex min-w-0 flex-col gap-3.5">
              <form.AppField name="name">
                {(field) => <field.TextField label="Name" required maxLength={200} className="gap-1.5" />}
              </form.AppField>
              <form.AppField name="category">
                {(field) => (
                  <field.TextField
                    label="Category"
                    placeholder="Kurta, Saree, Shoes…"
                    maxLength={60}
                    className="gap-1.5"
                    description="Groups what each customer buys, e.g. “loves kurtas”."
                  />
                )}
              </form.AppField>
              <form.AppField name="description">
                {(field) => (
                  <field.TextareaField
                    label="Description"
                    rows={3}
                    maxLength={2000}
                    className="gap-1.5"
                    description="Fabric, fit and care. The AI uses it to match questions like “cotton kurta for summer”."
                  />
                )}
              </form.AppField>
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
            <form.Field name="variants" mode="array">
              {(variants) => (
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
                    {variants.state.value.map((_, i) => (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: rows are only appended or removed by position
                        key={i}
                        className="grid grid-cols-[minmax(0,1fr)_84px_60px_28px] items-center gap-2 border-b px-2.5 py-1.5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_110px_80px_28px]"
                      >
                        <form.Field name={`variants[${i}].label`}>
                          {(field) => (
                            <Input
                              aria-label={`Variant ${i + 1} label`}
                              placeholder={i === 0 ? 'e.g. Rust / M' : ''}
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value)}
                              aria-invalid={invalid(field.state.meta)}
                              className="h-8"
                            />
                          )}
                        </form.Field>
                        <form.Field name={`variants[${i}].sku`}>
                          {(field) => (
                            <Input
                              aria-label={`Variant ${i + 1} SKU`}
                              placeholder="Optional"
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value.toUpperCase())}
                              aria-invalid={invalid(field.state.meta)}
                              className="h-8 font-mono text-xs max-sm:hidden"
                            />
                          )}
                        </form.Field>
                        <form.Field name={`variants[${i}].price`}>
                          {(field) => (
                            <Input
                              aria-label={`Variant ${i + 1} price`}
                              inputMode="decimal"
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                              aria-invalid={invalid(field.state.meta)}
                              className="h-8 text-end tabular-nums"
                            />
                          )}
                        </form.Field>
                        <form.Field name={`variants[${i}].stock`}>
                          {(field) => (
                            <Input
                              aria-label={`Variant ${i + 1} stock`}
                              inputMode="numeric"
                              value={field.state.value}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value.replace(/\D/g, ''))}
                              aria-invalid={invalid(field.state.meta)}
                              className="h-8 text-end tabular-nums"
                            />
                          )}
                        </form.Field>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="size-7"
                          aria-label={`Remove variant ${i + 1}`}
                          disabled={variants.state.value.length === 1}
                          onClick={() => variants.removeValue(i)}
                        >
                          <X />
                        </Button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => variants.pushValue(blankRow(variants.state.value.at(-1)?.price ?? ''))}
                      className="flex h-9 w-full items-center gap-1.5 px-3 font-medium text-foreground transition-colors hover:bg-accent"
                    >
                      <Plus className="size-3.5" />
                      Add variant
                    </button>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    One option only? Call it “Default” and the AI just quotes the price.
                  </span>
                  {submitted && !variants.state.meta.isValid && (
                    <FieldError className="text-[13px]" errors={variants.state.meta.errors} />
                  )}
                </div>
              )}
            </form.Field>
          )}
          <form.FormError error={save.error} />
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
          <form.SubmitButton className="max-sm:h-11">{editing ? 'Save' : 'Save product'}</form.SubmitButton>
        </div>
      </form>
    </form.AppForm>
  )
}
