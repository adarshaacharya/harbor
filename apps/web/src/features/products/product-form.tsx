import { type CreateProductBody, createProductBody, formatMoney, type ProductItem, variantInput } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { catalogSourceQuery, createProduct, updateProduct, workspaceQuery } from '@/lib/api'
import { savedToast } from '../changes/undo'
import { sourceWord } from '../settings/connectors/sheet-page'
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
  /** Minutes, as typed; empty for an ordinary product. */
  durationMinutes: z.string().regex(/^\d{0,4}$/, 'Minutes, like 45'),
  /** One question per line. */
  bookingQuestions: z.string().max(1200),
  /** Option names as typed, separated by commas ("Colour, Size"). */
  optionNames: z.string().max(100),
  /** Days, as typed; empty: only what's in stock can be ordered. */
  preorderDays: z.string().regex(/^\d{0,3}$/, 'Days, like 7'),
  /** Percent, as typed; empty: no deposit. */
  preorderDeposit: z
    .string()
    .regex(/^\d{0,3}$/, 'A percent, like 50')
    .refine((v) => Number(v) <= 100, 'Up to 100%'),
  images: createProductBody.shape.images.unwrap(),
  variants: z.array(variantRow),
})
const newProductForm = productForm.extend({
  variants: z
    .array(variantRow)
    .refine((rows) => rows.some((r) => r.label.trim() && r.price), 'Add at least one variant with a price'),
})

/**
 * Add a product with its variants, or edit an existing product's name, description and photos, on its own page.
 * Stock and variants of an existing product are changed from the product list.
 */
export function ProductForm({
  product,
  onDone,
  onCancel,
}: {
  product?: ProductItem
  onDone: (saved: ProductItem) => void
  onCancel: () => void
}) {
  const queryClient = useQueryClient()
  const { data: workspace } = useQuery(workspaceQuery)
  const { data: catalog } = useQuery(catalogSourceQuery)
  const currency = product?.currency ?? workspace?.currency ?? 'USD'
  const editing = Boolean(product)

  const save = useMutation({
    mutationFn: (body: CreateProductBody) =>
      product?.synced
        ? updateProduct(product.id, { images: body.images })
        : product
          ? updateProduct(product.id, {
              name: body.name,
              description: body.description ?? '',
              category: body.category ?? '',
              images: body.images,
              durationMinutes: body.durationMinutes ?? null,
              bookingQuestions: body.bookingQuestions ?? [],
              preorderDays: body.preorderDays ?? null,
              preorderDeposit: body.preorderDays ? (body.preorderDeposit ?? null) : null,
              optionNames: body.optionNames ?? [],
            })
          : createProduct(body),
    onSuccess: (saved) => {
      if (editing) savedToast(queryClient, `Saved ${saved.name}`, (saved as { changeId?: string }).changeId)
      else toast.success(`Added ${saved.name} · the AI can offer it now`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      onDone(saved)
    },
  })
  const form = useAppForm({
    defaultValues: {
      name: product?.name ?? '',
      description: product?.description ?? '',
      category: product?.category ?? '',
      durationMinutes: product?.durationMinutes ? String(product.durationMinutes) : '',
      bookingQuestions: product?.bookingQuestions.join('\n') ?? '',
      preorderDays: product?.preorderDays ? String(product.preorderDays) : '',
      preorderDeposit: product?.preorderDeposit ? String(product.preorderDeposit) : '',
      optionNames: product?.optionNames.join(', ') ?? '',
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
        durationMinutes: Number(value.durationMinutes) || undefined,
        bookingQuestions: Number(value.durationMinutes) > 0 ? questionsOf(value.bookingQuestions) : [],
        preorderDays: Number(value.preorderDays) || undefined,
        preorderDeposit: (Number(value.preorderDays) && Number(value.preorderDeposit)) || undefined,
        optionNames: value.optionNames
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean)
          .slice(0, 3),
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
  const bookable = useStore(form.store, (s) => Number(s.values.durationMinutes) > 0)
  const preorders = useStore(form.store, (s) => Number(s.values.preorderDays) > 0)
  const rows = useStore(form.store, (s) => s.values.variants)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const valid = rows.filter((r) => r.label.trim() && r.price)
  const units = valid.reduce((n, r) => n + (Number(r.stock) || 0), 0)
  const invalid = (meta: { isBlurred: boolean; isValid: boolean }) => (meta.isBlurred || submitted) && !meta.isValid

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col text-[13px]">
        <div className="flex flex-col gap-6 pb-6">
          <div className="grid gap-6 md:grid-cols-[260px_minmax(0,1fr)]">
            <form.Field name="images">
              {(field) => (
                <PhotoPicker name={name || 'New product'} value={field.state.value} onChange={field.handleChange} />
              )}
            </form.Field>
            {product?.synced ? (
              <div className="flex min-w-0 flex-col gap-3.5">
                <p className="rounded-[10px] bg-muted px-3 py-2.5 text-muted-foreground">
                  From your {sourceWord(catalog?.source)}. Change the name, price and stock there; photos can be added
                  here.
                </p>
                <ReadOnly label="Name" value={product.name} />
                <ReadOnly label="Category" value={product.category} />
                <ReadOnly label="Description" value={product.description} />
              </div>
            ) : (
              <div className="flex min-w-0 flex-col gap-3.5">
                <form.AppField name="name">
                  {(field) => <field.TextField label="Name" required maxLength={200} className="gap-1.5" />}
                </form.AppField>
                <form.AppField name="category">
                  {(field) => (
                    <field.TextField
                      label="Category"
                      placeholder="Shirts, Shoes, Bags…"
                      maxLength={60}
                      className="gap-1.5"
                      description="Groups what each customer buys, e.g. “loves sneakers”."
                    />
                  )}
                </form.AppField>
                <form.AppField name="durationMinutes">
                  {(field) => (
                    <field.TextField
                      label="Booking length (minutes)"
                      inputMode="numeric"
                      placeholder="Leave empty for a product"
                      maxLength={4}
                      className="gap-1.5"
                      description="For a service customers book a time for, like a haircut or a fitting."
                    />
                  )}
                </form.AppField>
                {!bookable && (
                  <form.AppField name="optionNames">
                    {(field) => (
                      <field.TextField
                        label="Options"
                        placeholder="Colour, Size"
                        maxLength={100}
                        className="gap-1.5"
                        description="Name variants the same way, like “Red / L”, and the AI can find “any XL in red”."
                      />
                    )}
                  </form.AppField>
                )}
                {!bookable && (
                  <form.AppField name="preorderDays">
                    {(field) => (
                      <field.TextField
                        label="Pre-order when sold out (days)"
                        inputMode="numeric"
                        placeholder="Leave empty to sell only what's in stock"
                        maxLength={3}
                        className="gap-1.5"
                        description="Customers can still order it; it's ready this many days after."
                      />
                    )}
                  </form.AppField>
                )}
                {!bookable && preorders && (
                  <form.AppField name="preorderDeposit">
                    {(field) => (
                      <field.TextField
                        label="Deposit for pre-orders (%)"
                        inputMode="numeric"
                        placeholder="None"
                        maxLength={3}
                        className="gap-1.5"
                        description="Paid when ordering, the rest when it’s ready."
                      />
                    )}
                  </form.AppField>
                )}
                {bookable && (
                  <form.AppField name="bookingQuestions">
                    {(field) => (
                      <field.TextareaField
                        label="Ask before booking"
                        placeholder={'Event date?\nHair length?'}
                        rows={3}
                        className="gap-1.5"
                        description="One per line. The AI won’t book until each is answered."
                      />
                    )}
                  </form.AppField>
                )}
                <form.AppField name="description">
                  {(field) => (
                    <field.MarkdownField
                      label="Description"
                      minRows={5}
                      className="gap-1.5"
                      description="Fabric, fit and care. The AI uses it to match questions like “cotton shirt for summer”."
                    />
                  )}
                </form.AppField>
                {!editing && (
                  <div className="flex flex-col gap-1.5 rounded-lg border bg-sidebar p-3">
                    <span className="text-xs font-medium text-muted-foreground">How the AI will offer it</span>
                    <span className="text-pretty text-foreground">{aiPreview(name, rows, currency)}</span>
                  </div>
                )}
              </div>
            )}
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

        <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-7 md:px-7">
          <span className="flex-1 text-xs text-muted-foreground">
            {editing
              ? `${product?.variants.length} variants`
              : `${valid.length} ${valid.length === 1 ? 'variant' : 'variants'} · ${units} units`}
          </span>
          <Button type="button" variant="ghost" onClick={onCancel} className="max-sm:h-11">
            Cancel
          </Button>
          <form.SubmitButton className="max-sm:h-11">{editing ? 'Save changes' : 'Save product'}</form.SubmitButton>
        </div>
      </form>
    </form.AppForm>
  )
}

function ReadOnly({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className={value ? 'whitespace-pre-wrap text-foreground' : 'text-faint-foreground'}>
        {value || 'Empty'}
      </span>
    </div>
  )
}

/** The questions typed one per line, blanks dropped. */
const questionsOf = (text: string) =>
  text
    .split('\n')
    .map((q) => q.trim())
    .filter((q) => q.length >= 2)
    .slice(0, 10)
