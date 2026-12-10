import {
  type CreateProductBody,
  createProductBody,
  formatMoney,
  type ProductItem,
  type UpdateProductBody,
  updateVariantBody,
  type VariantEdit,
  variantEdit,
  variantInput,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { type CSSProperties, type ReactNode, useId, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAbility } from '@/hooks/use-ability'
import {
  catalogSourceQuery,
  createProduct,
  productsQuery,
  suppliersQuery,
  updateProduct,
  variantCostsQuery,
  workspaceQuery,
} from '@/lib/api'
import { savedToast } from '../changes/undo'
import { sourceWord } from '../settings/connectors/sheet-page'
import { detailRowsOf, detailsOf, ProductDetails } from './details'
import { ProductPairs } from './pairs'
import { PhotoPicker } from './photo-picker'
import { ProductSupplier } from './suppliers'
import { CostRows, StockInput, VariantPhoto } from './variant-fields'

type Variant = ProductItem['variants'][number]

/** A variant as typed: `id` for a saved one, none for one added here. */
type Row = {
  id?: string
  label: string
  sku: string
  compareAtPrice: string
  price: string
  stock: string
  image: string | null
}
const blankRow = (price = ''): Row => ({ label: '', sku: '', compareAtPrice: '', price, stock: '0', image: null })
const rowOf = (v: Variant): Row => ({
  id: v.id,
  label: v.label,
  sku: v.sku ?? '',
  compareAtPrice: v.compareAtPrice == null ? '' : String(v.compareAtPrice),
  price: String(v.price),
  stock: String(v.stock),
  image: v.image,
})
/** A row counts once it's saved or something is typed in it; blank ones are left out. */
const counted = (r: Row) => Boolean(r.id || r.label.trim() || r.price)
/** The only variant needs no name: it's "Default", and the AI just quotes its price. */
const labelOf = (r: Row) => r.label.trim() || 'Default'
const numberOf = (text: string) => (text === '' ? null : Number(text))

const list = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

/** What the AI will say about the draft, so the owner sees the effect of names, prices and stock. */
function aiPreview(name: string, rows: Row[], currency: string) {
  const valid = rows.filter((r) => counted(r) && r.price)
  if (!name.trim() || !valid.length) return 'Add a name and a price to see how the AI will describe it.'
  const prices = valid.map((r) => Number(r.price))
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const range =
    min === max ? formatMoney(min, currency) : `${formatMoney(min, currency)} to ${formatMoney(max, currency)}`
  const soldOut = valid.filter((r) => Number(r.stock) === 0).map(labelOf)
  const inStock = valid.filter((r) => Number(r.stock) > 0).map(labelOf)
  const labels = valid.map(labelOf)
  const single = valid.length === 1 && labels[0] === 'Default'
  const intro = single ? `${name.trim()} is ${range}.` : `${name.trim()} comes in ${list(labels)} for ${range}.`
  const out = soldOut.length
    ? ` ${list(soldOut)} ${soldOut.length > 1 ? 'are' : 'is'} sold out right now, so I can offer ${
        inStock.length ? list(inStock) : 'something similar'
      } instead.`
    : ''
  return `“${intro}${out}”`
}

// The server's rules. Numbers are typed as text: empty, or a number the server accepts.
const numberText = (rule: z.ZodType, message: string) =>
  z.string().refine((v) => v === '' || rule.safeParse(Number(v)).success, message)

const variantRow = z
  .object({
    id: z.string().optional(),
    label: z.string().trim().max(80),
    sku: variantInput.shape.sku.unwrap(),
    compareAtPrice: numberText(updateVariantBody.shape.compareAtPrice.unwrap().unwrap(), 'Enter a price'),
    price: numberText(variantInput.shape.price, 'Enter a price'),
    stock: numberText(variantInput.shape.stock.unwrap(), 'Enter a whole number'),
    image: z.string().nullable(),
  })
  .refine((r) => !r.compareAtPrice || !r.price || Number(r.compareAtPrice) > Number(r.price), {
    path: ['compareAtPrice'],
    message: 'Put a price above the current one, or leave it empty',
  })

const productForm = z
  .object({
    kind: z.enum(['product', 'service']),
    name: createProductBody.shape.name,
    description: createProductBody.shape.description.unwrap(),
    category: createProductBody.shape.category.unwrap(),
    /** Minutes, as typed; only a service has them. */
    durationMinutes: z.string(),
    /** One question per line. */
    bookingQuestions: z.string().max(1200),
    /** Option names as typed, separated by commas ("Colour, Size"). */
    optionNames: z.string().max(100),
    preorder: z.boolean(),
    preorderDays: z.string(),
    preorderDeposit: z.string(),
    images: createProductBody.shape.images.unwrap(),
    variants: z.array(variantRow).superRefine((rows, ctx) => {
      const used = rows.flatMap((r, i) => (counted(r) ? [i] : []))
      if (!used.length) ctx.addIssue({ code: 'custom', path: [0, 'price'], message: 'Add a price' })
      for (const i of used) {
        const r = rows[i]
        if (r && !r.price) ctx.addIssue({ code: 'custom', path: [i, 'price'], message: 'Add a price' })
        if (r && used.length > 1 && !r.label.trim())
          ctx.addIssue({ code: 'custom', path: [i, 'label'], message: 'Name each variant, like “Red / L”' })
      }
    }),
    /** Costs changed here, by variant id. */
    costs: z.record(z.string(), numberText(variantEdit.shape.cost.unwrap().unwrap(), 'Enter a price')),
    supplierId: z.string().nullable(),
    pairsWith: z.array(z.string()),
    details: z.array(z.object({ name: z.string(), value: z.string(), from: z.enum(['text', 'photo']).optional() })),
  })
  .superRefine((v, ctx) => {
    const check = (rule: z.ZodType, text: string, path: string, message: string) => {
      if (!rule.safeParse(Number(text)).success) ctx.addIssue({ code: 'custom', path: [path], message })
    }
    if (v.kind === 'service')
      check(createProductBody.shape.durationMinutes.unwrap(), v.durationMinutes, 'durationMinutes', 'Minutes, like 45')
    if (v.kind === 'product' && v.preorder) {
      check(createProductBody.shape.preorderDays.unwrap(), v.preorderDays, 'preorderDays', 'Days, like 7')
      if (v.preorderDeposit)
        check(createProductBody.shape.preorderDeposit.unwrap(), v.preorderDeposit, 'preorderDeposit', 'Up to 100%')
    }
  })
type FormValues = z.input<typeof productForm>

function formOf(product?: ProductItem): FormValues {
  return {
    kind: product?.durationMinutes ? 'service' : 'product',
    name: product?.name ?? '',
    description: product?.description ?? '',
    category: product?.category ?? '',
    durationMinutes: product?.durationMinutes ? String(product.durationMinutes) : '',
    bookingQuestions: product?.bookingQuestions.join('\n') ?? '',
    optionNames: product?.optionNames.join(', ') ?? '',
    preorder: Boolean(product?.preorderDays),
    preorderDays: product?.preorderDays ? String(product.preorderDays) : '',
    preorderDeposit: product?.preorderDeposit ? String(product.preorderDeposit) : '',
    images: product?.images ?? [],
    variants: product ? product.variants.map(rowOf) : [blankRow()],
    costs: {},
    supplierId: product?.supplierId ?? null,
    pairsWith: product?.pairsWith ?? [],
    details: product ? detailRowsOf(product.details) : [],
  }
}

const namesOf = (text: string) =>
  text
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
    .slice(0, 3)

/** The questions typed one per line, blanks dropped. */
const questionsOf = (text: string) =>
  text
    .split('\n')
    .map((q) => q.trim())
    .filter((q) => q.length >= 2)
    .slice(0, 10)

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * What the page's Save sends: only what differs from the product as the form loaded it, so a stock count a sale
 * changed meanwhile isn't put back. A synced product sends only what's the shop's own here.
 */
function changesOf(v: FormValues, p: ProductItem, costs: Record<string, number | null> = {}): UpdateProductBody {
  const service = v.kind === 'service'
  const preorder = !service && v.preorder
  const next: Record<string, unknown> = {
    images: v.images,
    supplierId: v.supplierId,
    pairsWith: v.pairsWith,
    details: detailsOf(v.details),
    ...(p.synced
      ? {}
      : {
          name: v.name.trim(),
          description: v.description.trim(),
          category: v.category.trim(),
          durationMinutes: service ? Number(v.durationMinutes) : null,
          ...(service ? { bookingQuestions: questionsOf(v.bookingQuestions) } : {}),
          preorderDays: preorder ? Number(v.preorderDays) : null,
          preorderDeposit: preorder ? Number(v.preorderDeposit) || null : null,
          ...(service ? {} : { optionNames: namesOf(v.optionNames) }),
        }),
  }
  const before: Record<string, unknown> = {
    images: p.images,
    supplierId: p.supplierId,
    pairsWith: p.pairsWith,
    details: p.details,
    name: p.name,
    description: p.description ?? '',
    category: p.category ?? '',
    durationMinutes: p.durationMinutes,
    bookingQuestions: p.bookingQuestions,
    preorderDays: p.preorderDays,
    preorderDeposit: p.preorderDeposit,
    optionNames: p.optionNames,
  }
  const body = Object.fromEntries(Object.entries(next).filter(([k, value]) => !same(value, before[k])))

  const saved = new Map(p.variants.map((x) => [x.id, x]))
  const variants: VariantEdit[] = []
  for (const r of v.variants) {
    const was = r.id ? saved.get(r.id) : undefined
    if (!r.id || !was) continue
    const edit: VariantEdit = { id: r.id }
    if (!p.synced) {
      if (labelOf(r) !== was.label) edit.label = labelOf(r)
      if (r.sku.trim() !== (was.sku ?? '')) edit.sku = r.sku.trim()
      if (Number(r.price) !== was.price) edit.price = Number(r.price)
      if (numberOf(r.compareAtPrice) !== was.compareAtPrice) edit.compareAtPrice = numberOf(r.compareAtPrice)
      if (!service && Number(r.stock) !== was.stock) edit.stock = Number(r.stock) || 0
    }
    // A photo taken off the product goes from its variants too.
    const image = r.image && v.images.includes(r.image) ? r.image : null
    if (image !== was.image) edit.image = image
    const cost = v.costs[r.id]
    if (cost !== undefined && numberOf(cost) !== (costs[r.id] ?? null)) edit.cost = numberOf(cost)
    if (Object.keys(edit).length > 1) variants.push(edit)
  }
  const kept = new Set(v.variants.map((r) => r.id))
  const removeVariants = p.variants.filter((x) => !kept.has(x.id)).map((x) => x.id)
  const addVariants = v.variants
    .filter((r) => !r.id && counted(r))
    .map((r) => ({
      label: labelOf(r),
      sku: r.sku.trim() || undefined,
      price: Number(r.price),
      compareAtPrice: numberOf(r.compareAtPrice),
      stock: service ? 0 : Number(r.stock) || 0,
      image: r.image && v.images.includes(r.image) ? r.image : null,
    }))
  return {
    ...(body as UpdateProductBody),
    ...(variants.length ? { variants } : {}),
    ...(addVariants.length ? { addVariants } : {}),
    ...(removeVariants.length ? { removeVariants } : {}),
  }
}

function newProductOf(v: FormValues, currency: string): CreateProductBody {
  const service = v.kind === 'service'
  const preorder = !service && v.preorder
  return {
    name: v.name.trim(),
    description: v.description.trim() || undefined,
    category: v.category.trim() || undefined,
    currency,
    images: v.images,
    durationMinutes: service ? Number(v.durationMinutes) : undefined,
    bookingQuestions: service ? questionsOf(v.bookingQuestions) : [],
    preorderDays: preorder ? Number(v.preorderDays) : undefined,
    preorderDeposit: (preorder && Number(v.preorderDeposit)) || undefined,
    optionNames: service ? [] : namesOf(v.optionNames),
    variants: v.variants.filter(counted).map((r) => ({
      label: labelOf(r),
      sku: r.sku.trim() || undefined,
      price: Number(r.price),
      stock: service ? 0 : Number(r.stock) || 0,
    })),
  }
}

/** The variants table's columns: Was only on a saved product, Stock only for what's kept in stock. */
const columns = (editing: boolean, service: boolean) => {
  const end = [...(service ? [] : ['auto']), '28px']
  return {
    '--cols': ['minmax(0,1fr)', '90px', ...end].join(' '),
    '--cols-sm': ['minmax(0,1.3fr)', 'minmax(0,1fr)', ...(editing ? ['90px'] : []), '110px', ...end].join(' '),
  } as CSSProperties
}
const GRID = 'grid grid-cols-(--cols) items-center gap-2 sm:grid-cols-(--cols-sm)'

/**
 * Add a product, or edit one on its page: photos, name and price first, then its variants and stock, then what
 * the AI uses to sell it. Everything waits for the one Save at the bottom; Discard puts it all back. `children`
 * (reviews, history) sit between the form and its Save bar.
 */
export function ProductForm({
  product,
  onDone,
  onCancel,
  children,
}: {
  product?: ProductItem
  /** After adding one. */
  onDone: (saved: ProductItem) => void
  onCancel: () => void
  children?: ReactNode
}) {
  const queryClient = useQueryClient()
  const formId = useId()
  const ability = useAbility()
  const canDelete = ability.can('delete', 'Product')
  const { data: workspace } = useQuery(workspaceQuery)
  const { data: catalog } = useQuery(catalogSourceQuery)
  const canSeeCosts = Boolean(product) && ability.can('update', 'Product')
  const { data: costs } = useQuery({ ...variantCostsQuery(product?.id ?? ''), enabled: canSeeCosts })
  const currency = product?.currency ?? workspace?.currency ?? 'USD'
  const editing = Boolean(product)
  const synced = Boolean(product?.synced)

  const create = useMutation({
    mutationFn: createProduct,
    onSuccess: (saved) => {
      toast.success(`Added ${saved.name} · the AI can offer it now`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      onDone(saved)
    },
  })
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateProductBody }) => updateProduct(id, body),
    onSuccess: ({ changeId, ...saved }, { body }) => {
      savedToast(queryClient, `Saved ${saved.name}`, changeId)
      // Shown at once, so the form doesn't flash "unsaved" while the list reloads.
      queryClient.setQueryData(productsQuery.queryKey, (all) => all?.map((p) => (p.id === saved.id ? saved : p)))
      const costed = body.variants?.filter((v) => v.cost !== undefined) ?? []
      if (costed.length)
        queryClient.setQueryData(variantCostsQuery(saved.id).queryKey, (old) => ({
          ...old,
          ...Object.fromEntries(costed.map((v) => [v.id, v.cost ?? null])),
        }))
      form.reset(formOf(saved))
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      if (body.supplierId !== undefined) void queryClient.invalidateQueries({ queryKey: suppliersQuery.queryKey })
    },
  })
  const form = useAppForm({
    defaultValues: formOf(product),
    validators: { onChange: productForm },
    onSubmit: async ({ value }) => {
      if (product) await update.mutateAsync({ id: product.id, body: changesOf(value, base ?? product, costs) })
      else await create.mutateAsync(newProductOf(value, currency))
    },
  })

  // The product as the form loaded it: what a save is compared with. It follows fresh data (a sale, an edit in
  // chat) until the owner starts typing, then holds, so their save changes only what they changed.
  const touched = useStore(form.store, (s) => s.isTouched)
  const [base, setBase] = useState(product)
  if (!touched && product !== base) setBase(product)

  const values = useStore(form.store, (s) => s.values)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  const submitting = useStore(form.store, (s) => s.isSubmitting)
  const rowError = useStore(form.store, (s) => {
    for (const [key, meta] of Object.entries(s.fieldMeta)) {
      const error = (meta?.errors as ({ message?: string } | undefined)[] | undefined)?.find((e) => e?.message)
      if (key.startsWith('variants[') && error && (meta?.isBlurred || s.submissionAttempts > 0)) return error.message
    }
    return undefined
  })
  const dirty = base ? Object.keys(changesOf(values, base, costs)).length > 0 : true
  const service = values.kind === 'service'
  const rows = values.variants
  const valid = rows.filter((r) => counted(r) && r.price)
  const units = valid.reduce((n, r) => n + (Number(r.stock) || 0), 0)
  const invalid = (meta: { isBlurred: boolean; isValid: boolean }) => (meta.isBlurred || submitted) && !meta.isValid
  const savedLabel = new Map(base?.variants.map((v) => [v.id, v.label]))

  return (
    <form.AppForm>
      <form id={formId} onSubmit={submitWith(form)} noValidate className="flex flex-col gap-8 pb-8 text-[13px]">
        <div className="grid gap-6 md:grid-cols-[260px_minmax(0,1fr)]">
          <form.Field name="images">
            {(field) => (
              <PhotoPicker
                name={values.name || 'New product'}
                value={field.state.value}
                onChange={field.handleChange}
              />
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
              <div className="flex flex-wrap items-end gap-3.5">
                <form.AppField name="category">
                  {(field) => (
                    <field.TextField
                      label="Category"
                      placeholder="Shirts, Shoes, Bags…"
                      maxLength={60}
                      className="min-w-48 flex-1 gap-1.5"
                    />
                  )}
                </form.AppField>
                <form.Field name="kind">
                  {(field) => (
                    <Tabs
                      value={field.state.value}
                      onValueChange={(k) => field.handleChange(k as 'product' | 'service')}
                    >
                      <TabsList aria-label="Type" className="h-9">
                        <TabsTrigger value="product">Product</TabsTrigger>
                        <TabsTrigger value="service">Service</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  )}
                </form.Field>
              </div>
              {service && (
                <>
                  <form.AppField name="durationMinutes">
                    {(field) => (
                      <field.TextField
                        label="Booking length (minutes)"
                        inputMode="numeric"
                        placeholder="45"
                        maxLength={4}
                        className="gap-1.5"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="bookingQuestions">
                    {(field) => (
                      <field.TextareaField
                        label="Ask before booking"
                        placeholder={'Event date?\nHair length?'}
                        rows={3}
                        className="gap-1.5"
                      />
                    )}
                  </form.AppField>
                </>
              )}
              <form.AppField name="description">
                {(field) => <field.MarkdownField label="Description" minRows={4} className="gap-1.5" />}
              </form.AppField>
              {!editing && (
                <div className="flex flex-col gap-1.5 rounded-lg border bg-sidebar p-3">
                  <span className="text-xs font-medium text-muted-foreground">How the AI will offer it</span>
                  <span className="text-pretty text-foreground">{aiPreview(values.name, rows, currency)}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <form.Field name="variants" mode="array">
          {(variants) => (
            <section aria-label="Variants" className="flex flex-col gap-2">
              <span className="flex items-baseline gap-2">
                <span className="font-medium text-foreground">Variants</span>
                <span className="text-xs text-muted-foreground">
                  {synced
                    ? `Prices in ${currency} · from your ${sourceWord(catalog?.source)}`
                    : `Prices in ${currency}`}
                </span>
              </span>
              {!service && !synced && (rows.length > 1 || values.optionNames) && (
                <form.AppField name="optionNames">
                  {(field) => (
                    <field.TextField
                      label="Options"
                      placeholder="Colour, Size"
                      maxLength={100}
                      className="max-w-sm gap-1.5 pb-1"
                    />
                  )}
                </form.AppField>
              )}
              <div className="overflow-hidden rounded-[10px] border" style={columns(editing, service)}>
                <div className={`${GRID} h-8 border-b bg-sidebar px-2.5 text-xs text-muted-foreground`}>
                  <span>Name</span>
                  <span className="max-sm:hidden">SKU</span>
                  {editing && (
                    <span className="max-sm:hidden" title="The price before a sale, shown struck through">
                      Was
                    </span>
                  )}
                  <span>Price</span>
                  {!service && <span>Stock</span>}
                  <span />
                </div>
                {variants.state.value.map((row, i) => {
                  const name = (row.id && savedLabel.get(row.id)) || `Variant ${i + 1}`
                  return (
                    <div key={row.id ?? `new-${i}`} className={`${GRID} border-b px-2.5 py-1.5`}>
                      <span className="flex min-w-0 items-center gap-2">
                        {editing && values.images.length > 0 && (
                          <form.Field name={`variants[${i}].image`}>
                            {(field) => (
                              <VariantPhoto
                                label={name}
                                name={values.name}
                                images={values.images}
                                value={field.state.value}
                                onChange={field.handleChange}
                              />
                            )}
                          </form.Field>
                        )}
                        <form.Field name={`variants[${i}].label`}>
                          {(field) => (
                            <Input
                              aria-label={`${name} name`}
                              placeholder={rows.length === 1 ? 'Default' : 'e.g. Red / L'}
                              value={field.state.value}
                              disabled={synced}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value)}
                              aria-invalid={invalid(field.state.meta)}
                              className="h-8"
                            />
                          )}
                        </form.Field>
                      </span>
                      <form.Field name={`variants[${i}].sku`}>
                        {(field) => (
                          <Input
                            aria-label={`${name} SKU`}
                            placeholder="Optional"
                            value={field.state.value}
                            disabled={synced}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value.toUpperCase())}
                            aria-invalid={invalid(field.state.meta)}
                            className="h-8 font-mono text-xs max-sm:hidden"
                          />
                        )}
                      </form.Field>
                      {editing && (
                        <form.Field name={`variants[${i}].compareAtPrice`}>
                          {(field) => (
                            <Input
                              aria-label={`${name} was price`}
                              inputMode="decimal"
                              placeholder="—"
                              value={field.state.value}
                              disabled={synced}
                              onBlur={field.handleBlur}
                              onChange={(e) => field.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                              aria-invalid={invalid(field.state.meta)}
                              className={`h-8 text-end tabular-nums max-sm:hidden ${
                                field.state.value ? 'text-muted-foreground line-through' : ''
                              }`}
                            />
                          )}
                        </form.Field>
                      )}
                      <form.Field name={`variants[${i}].price`}>
                        {(field) => (
                          <Input
                            aria-label={`${name} price`}
                            inputMode="decimal"
                            value={field.state.value}
                            disabled={synced}
                            onBlur={field.handleBlur}
                            onChange={(e) => field.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                            aria-invalid={invalid(field.state.meta)}
                            className="h-8 text-end tabular-nums"
                          />
                        )}
                      </form.Field>
                      {!service && (
                        <form.Field name={`variants[${i}].stock`}>
                          {(field) => (
                            <StockInput
                              label={name}
                              value={field.state.value}
                              onChange={field.handleChange}
                              onBlur={field.handleBlur}
                              disabled={synced}
                              invalid={invalid(field.state.meta)}
                            />
                          )}
                        </form.Field>
                      )}
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        className={synced ? 'invisible size-7' : 'size-7'}
                        aria-label={`Remove ${name}`}
                        disabled={synced || rows.length === 1 || (Boolean(row.id) && !canDelete)}
                        onClick={() => variants.removeValue(i)}
                      >
                        <X />
                      </Button>
                    </div>
                  )
                })}
                {!synced && (
                  <button
                    type="button"
                    onClick={() => variants.pushValue(blankRow(variants.state.value.at(-1)?.price ?? ''))}
                    className="flex h-9 w-full items-center gap-1.5 px-3 font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    <Plus className="size-3.5" />
                    Add variant
                  </button>
                )}
              </div>
              {rowError && <p className="text-destructive">{rowError}</p>}
            </section>
          )}
        </form.Field>

        {!service && !synced && (
          <div className="flex max-w-md flex-col gap-3">
            <form.AppField name="preorder">
              {(field) => <field.SwitchField label="Take orders when sold out" className="w-fit gap-3" />}
            </form.AppField>
            {values.preorder && (
              <div className="grid gap-3 sm:grid-cols-2">
                <form.AppField name="preorderDays">
                  {(field) => (
                    <field.TextField
                      label="Ready in (days)"
                      inputMode="numeric"
                      placeholder="7"
                      maxLength={3}
                      className="gap-1.5"
                    />
                  )}
                </form.AppField>
                <form.AppField name="preorderDeposit">
                  {(field) => (
                    <field.TextField
                      label="Deposit for pre-orders (%)"
                      inputMode="numeric"
                      placeholder="None"
                      maxLength={3}
                      className="gap-1.5"
                    />
                  )}
                </form.AppField>
              </div>
            )}
          </div>
        )}

        {product && costs && (
          <form.Field name="costs">
            {(field) => (
              <CostRows
                rows={rows.flatMap((r) => (r.id ? [{ id: r.id, label: labelOf(r), price: r.price }] : []))}
                saved={costs}
                value={field.state.value}
                onChange={field.handleChange}
              />
            )}
          </form.Field>
        )}
        {product && (
          <form.Field name="details">
            {(field) => (
              <ProductDetails productId={product.id} rows={field.state.value} onChange={field.handleChange} />
            )}
          </form.Field>
        )}
        {product && (
          <form.Field name="pairsWith">
            {(field) => <ProductPairs productId={product.id} value={field.state.value} onChange={field.handleChange} />}
          </form.Field>
        )}
        {product && (
          <form.Field name="supplierId">
            {(field) => <ProductSupplier value={field.state.value} onChange={field.handleChange} />}
          </form.Field>
        )}
        <form.FormError error={update.error ?? create.error} />
      </form>

      {children}

      <div className="sticky bottom-0 z-10 -mx-4 flex items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6">
        <span className="flex-1 text-xs text-muted-foreground">
          {editing
            ? dirty
              ? 'You have unsaved changes'
              : 'All changes saved'
            : `${valid.length} ${valid.length === 1 ? 'variant' : 'variants'}${service ? '' : ` · ${units} in stock`}`}
        </span>
        {editing ? (
          <Button type="button" size="sm" variant="ghost" disabled={!dirty || submitting} onClick={() => form.reset()}>
            Discard
          </Button>
        ) : (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <form.SubmitButton form={formId} size="sm" disabled={editing && !dirty}>
          {editing ? 'Save changes' : 'Save product'}
        </form.SubmitButton>
      </div>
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
