import { formatMoney, type ProductItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { ImageIcon, MoreHorizontal, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/page-header'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import {
  catalogSourceQuery,
  createVariant,
  deleteProduct,
  deleteVariant,
  productsQuery,
  saveVariantCost,
  setVariantPhoto,
  stockHistoryQuery,
  updateProduct,
  updateVariant,
  variantCostsQuery,
} from '@/lib/api'
import { ChangeHistory, savedToast } from '../changes/undo'
import { sourceWord } from '../settings/connectors/sheet-page'
import { StockStepper } from '.'
import { ProductDetails } from './details'
import { ProductPairs } from './pairs'
import { ProductForm } from './product-form'
import { ProductThumb } from './product-thumb'
import { ProductReviews } from './reviews'
import { ProductSupplier } from './suppliers'

type Variant = ProductItem['variants'][number]

/**
 * A product on its own page. Adding one sets its variants up front; an existing one is edited in place: details
 * and photos, every variant's name, SKU, price and stock, whether the AI offers it, and deleting it.
 */
export function ProductPage({ productId }: { productId?: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const ability = useAbility()
  const { data, isPending } = useQuery({ ...productsQuery, enabled: Boolean(productId) })
  const product = productId ? data?.find((p) => p.id === productId) : undefined
  const [confirmDelete, setConfirmDelete] = useState(false)
  const back = () => navigate({ to: '/products' })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['products'] })
  const toggle = useMutation({
    mutationFn: (active: boolean) => updateProduct(productId ?? '', { active }),
    onSuccess: (saved) => {
      savedToast(queryClient, saved.active ? 'The AI offers it again' : 'Hidden from the AI', saved.changeId)
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteProduct(productId ?? ''),
    onSuccess: () => {
      toast.success('Product deleted')
      refresh()
      back()
    },
    onError: (err) => toast.error(err.message),
  })
  const active = toggle.isPending ? Boolean(toggle.variables) : product?.active

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title={productId ? (product?.name ?? 'Product') : 'Add product'}
        back={{ to: '/products', label: 'Products' }}
      />
      <div className="flex w-full max-w-5xl flex-col gap-6 px-4 pt-4 md:px-7 md:pt-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
              <h1 className="text-xl font-semibold tracking-[-0.015em] text-foreground">
                {productId ? (product?.name ?? 'Product') : 'Add product'}
              </h1>
              <p className="text-muted-foreground">
                {productId ? product && summary(product) : 'Each variant has its own price and stock, e.g. “Rust / M”.'}
              </p>
            </div>
            {product && ability.can('update', 'Product') && (
              <span className="flex items-center gap-2 text-muted-foreground">
                {active ? 'Shown to the AI' : 'Hidden from the AI'}
                <Switch
                  checked={Boolean(active)}
                  disabled={toggle.isPending}
                  onCheckedChange={(on) => toggle.mutate(on)}
                  aria-label="Shown to the AI"
                />
              </span>
            )}
            {product && !product.synced && ability.can('delete', 'Product') && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label="More">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                    <Trash2 />
                    Delete product
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {productId && isPending ? (
          <Skeleton className="h-96 rounded-[12px]" />
        ) : productId && !product ? (
          <div className="flex flex-col items-start gap-3 text-muted-foreground">
            This product was deleted.
            <Button asChild variant="outline" size="sm">
              <Link to="/products">Back to products</Link>
            </Button>
          </div>
        ) : (
          <>
            {product && <VariantsEditor product={product} />}
            {product && <CostPrices product={product} />}
            {product && <ProductSupplier productId={product.id} supplierId={product.supplierId} />}
            {product && <ProductPairs product={product} />}
            {product && <ProductDetails key={JSON.stringify(product.details)} product={product} />}
            {product && <ProductReviews productId={product.id} />}
            {product && <StockHistory productId={product.id} />}
            <ProductForm key={product?.id ?? 'new'} product={product} onDone={back} onCancel={back} />
            {product && <ChangeHistory productId={product.id} />}
          </>
        )}
      </div>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {product?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The AI stops offering it. Past orders keep their lines. To pause it instead, hide it from the AI.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={() => remove.mutate()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function summary(p: ProductItem) {
  const units = p.variants.reduce((n, v) => n + v.stock, 0)
  const prices = p.variants.map((v) => v.price)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const price =
    min === max ? formatMoney(min, p.currency) : `${formatMoney(min, p.currency)}–${formatMoney(max, p.currency)}`
  // A service is booked by the time it takes, not kept in stock.
  const stock = p.durationMinutes ? `${p.durationMinutes} min service` : `${units} in stock`
  return `${p.variants.length} ${p.variants.length === 1 ? 'variant' : 'variants'} · ${stock} · ${price}`
}

const GRID =
  'grid grid-cols-[minmax(0,1fr)_90px_auto_28px] items-center gap-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_90px_110px_auto_28px]'

/** Every variant, edited in place: changes save when you leave a field. */
function VariantsEditor({ product }: { product: ProductItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product') && !product.synced
  const { data: catalog } = useQuery(catalogSourceQuery)
  const [label, setLabel] = useState('')
  const [sku, setSku] = useState('')
  const [price, setPrice] = useState('')
  const [stock, setStock] = useState('')
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['products'] })
  const add = useMutation({
    mutationFn: () =>
      createVariant(product.id, {
        label: label.trim(),
        sku: sku.trim() || undefined,
        price: Number(price),
        stock: Number(stock) || 0,
      }),
    onSuccess: () => {
      setLabel('')
      setSku('')
      setPrice('')
      setStock('')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <section className="flex flex-col gap-2">
      <span className="flex items-baseline gap-2">
        <span className="font-medium text-foreground">Variants</span>
        <span className="text-xs text-muted-foreground">
          {product.synced
            ? `Prices in ${product.currency} · from your ${sourceWord(catalog?.source)}`
            : `Prices in ${product.currency} · changes save as you go`}
        </span>
      </span>
      <div className="overflow-hidden rounded-[10px] border">
        <div className={`${GRID} h-8 border-b bg-sidebar px-2.5 text-xs text-muted-foreground`}>
          <span>Name</span>
          <span className="max-sm:hidden">SKU</span>
          <span className="max-sm:hidden" title="The price before a sale, shown struck through">
            Was
          </span>
          <span>Price</span>
          <span>Stock</span>
          <span />
        </div>
        {product.variants.map((v) => (
          <VariantEditRow key={v.id} product={product} variant={v} canEdit={canEdit} />
        ))}
        {canEdit && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (label.trim() && price) add.mutate()
            }}
            className={`${GRID} px-2.5 py-1.5`}
          >
            <Input
              aria-label="New variant name"
              placeholder="New variant, e.g. Blue / L"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="h-8"
            />
            <Input
              aria-label="New variant SKU"
              placeholder="Optional"
              value={sku}
              onChange={(e) => setSku(e.target.value.toUpperCase())}
              className="h-8 font-mono text-xs max-sm:hidden"
            />
            <span className="max-sm:hidden" />
            <Input
              aria-label="New variant price"
              inputMode="decimal"
              placeholder="Price"
              value={price}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))}
              className="h-8 text-end tabular-nums"
            />
            <Input
              aria-label="New variant stock"
              inputMode="numeric"
              placeholder="0"
              value={stock}
              onChange={(e) => setStock(e.target.value.replace(/\D/g, ''))}
              className="h-8 w-24 text-center tabular-nums"
            />
            <Button
              type="submit"
              size="icon-sm"
              variant="outline"
              className="size-7"
              aria-label="Add variant"
              title="Add variant"
              disabled={!label.trim() || !price || add.isPending}
            >
              <Plus />
            </Button>
          </form>
        )}
      </div>
    </section>
  )
}

function VariantEditRow({ product, variant, canEdit }: { product: ProductItem; variant: Variant; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['products'] })
  const save = useMutation({
    mutationFn: (body: { label?: string; sku?: string; price?: number; compareAtPrice?: number | null }) =>
      updateVariant(product.id, variant.id, body),
    onSuccess: (saved) => {
      savedToast(queryClient, 'Saved', saved.changeId)
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const remove = useMutation({
    mutationFn: () => deleteVariant(product.id, variant.id),
    onSuccess: refresh,
    onError: (err) => toast.error(err.message),
  })

  const field = (
    key: 'label' | 'sku' | 'price' | 'compareAtPrice',
    initial: string,
    extra: { className?: string; numeric?: boolean; placeholder?: string },
  ) => (
    <Input
      // Keyed by its value, so an Undo (or a change from Ask) shows here.
      key={initial}
      aria-label={`${variant.label} ${key === 'compareAtPrice' ? 'was price' : key}`}
      defaultValue={initial}
      placeholder={extra.placeholder}
      disabled={!canEdit}
      inputMode={extra.numeric ? 'decimal' : undefined}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      onBlur={(e) => {
        const value = e.target.value.trim()
        if (value === initial) return
        if (key === 'compareAtPrice') {
          const n = Number(value)
          // Empty takes it off sale; a "was" at or under the price means nothing.
          if (value && (!Number.isFinite(n) || n <= variant.price)) {
            e.target.value = initial
            toast.error('Put a price above the current one, or leave it empty')
            return
          }
          save.mutate({ compareAtPrice: value ? n : null })
        } else if (key === 'price') {
          const n = Number(value)
          if (!Number.isFinite(n) || n < 0) {
            e.target.value = initial
            return
          }
          save.mutate({ price: n })
        } else if (key === 'label') {
          if (!value) {
            e.target.value = initial
            return
          }
          save.mutate({ label: value })
        } else save.mutate({ sku: value })
      }}
      className={`h-8 ${extra.className ?? ''}`}
    />
  )

  return (
    <div className={`${GRID} border-b px-2.5 py-1.5`}>
      <span className="flex min-w-0 items-center gap-2">
        {product.images.length > 0 && <VariantPhoto product={product} variant={variant} />}
        {field('label', variant.label, {})}
      </span>
      <span className="max-sm:hidden">{field('sku', variant.sku ?? '', { className: 'font-mono text-xs' })}</span>
      <span className="max-sm:hidden">
        {field('compareAtPrice', variant.compareAtPrice == null ? '' : String(variant.compareAtPrice), {
          className:
            variant.compareAtPrice == null
              ? 'text-end tabular-nums'
              : 'text-end tabular-nums text-muted-foreground line-through',
          numeric: true,
          placeholder: '—',
        })}
      </span>
      {field('price', String(variant.price), { className: 'text-end tabular-nums', numeric: true })}
      <StockStepper product={product} variant={variant} />
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className={product.synced ? 'invisible size-7' : 'size-7'}
        aria-label={`Remove ${variant.label}`}
        disabled={!canEdit || product.variants.length === 1 || remove.isPending}
        onClick={() => remove.mutate()}
      >
        <X />
      </Button>
    </div>
  )
}

/** Which photo shows this option ("the red one"): the AI sends it first when a customer asks for it. */
function VariantPhoto({ product, variant }: { product: ProductItem; variant: Variant }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const pick = useMutation({
    mutationFn: (image: string | null) => setVariantPhoto(product.id, variant.id, image),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['products'] }),
    onError: (err) => toast.error(err.message),
  })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={!canEdit}>
        <button
          type="button"
          aria-label={`Photo for ${variant.label}`}
          title={variant.image ? 'Its photo' : 'Pick its photo'}
          className="shrink-0 rounded-md focus-visible:ring-2 focus-visible:ring-ring"
        >
          {variant.image ? (
            <ProductThumb name={product.name} src={variant.image} className="size-8" />
          ) : (
            <span className="flex size-8 items-center justify-center rounded-md border border-dashed text-muted-foreground">
              <ImageIcon className="size-3.5" />
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto p-2">
        <div className="grid grid-cols-4 gap-1.5">
          {product.images.map((src, i) => (
            <DropdownMenuItem key={src} asChild className="p-0">
              <button
                type="button"
                aria-label={`Photo ${i + 1}`}
                onClick={() => pick.mutate(src)}
                className={src === variant.image ? 'rounded-md ring-2 ring-primary' : 'rounded-md'}
              >
                <ProductThumb name={product.name} src={src} className="size-14" />
              </button>
            </DropdownMenuItem>
          ))}
        </div>
        {variant.image && (
          <DropdownMenuItem className="mt-1.5" onClick={() => pick.mutate(null)}>
            <X />
            No photo
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * What each size cost the shop: only owners see it, and the AI never bargains below it. Editable on synced
 * products too, since stores and sheets don't carry costs.
 */
function CostPrices({ product }: { product: ProductItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const { data: costs } = useQuery({ ...variantCostsQuery(product.id), enabled: canEdit })
  const save = useMutation({
    mutationFn: ({ variantId, cost }: { variantId: string; cost: number | null }) =>
      saveVariantCost(product.id, variantId, cost),
    onSuccess: (next) => queryClient.setQueryData(variantCostsQuery(product.id).queryKey, next),
    onError: (err) => toast.error(err.message),
  })
  if (!canEdit || !costs) return null
  return (
    <section className="flex flex-col gap-2">
      <span className="flex items-baseline gap-2">
        <span className="font-medium text-foreground">Cost</span>
        <span className="text-xs text-muted-foreground">Only you see this. The AI never bargains below it.</span>
      </span>
      <div className="overflow-hidden rounded-[10px] border">
        {product.variants.map((v) => {
          const initial = costs[v.id] == null ? '' : String(costs[v.id])
          return (
            <div key={v.id} className="flex items-center gap-3 border-b px-2.5 py-1.5 last:border-b-0">
              <span className="min-w-0 flex-1 truncate text-foreground">{v.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">sells at {v.price}</span>
              <Input
                aria-label={`${v.label} cost`}
                inputMode="decimal"
                placeholder="Cost"
                defaultValue={initial}
                key={initial}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                onBlur={(e) => {
                  const value = e.target.value.trim()
                  if (value === initial) return
                  const n = value === '' ? null : Number(value)
                  if (n != null && (!Number.isFinite(n) || n < 0)) {
                    e.target.value = initial
                    return
                  }
                  save.mutate({ variantId: v.id, cost: n })
                }}
                className="h-8 w-28 text-end tabular-nums"
              />
            </div>
          )
        })}
      </div>
    </section>
  )
}

const REASON: Record<string, string> = {
  sale: 'Sold',
  cancelled: 'Order cancelled',
  'order change': 'Order changed',
  return: 'Returned',
  restock: 'Restocked',
  count: 'Counted',
  edit: 'Edited',
  undo: 'Undone',
  'store sync': 'From your store',
  changed: 'Changed',
}

/** Every stock change of this product's options, newest first, with why: a sale, a return, a count. */
function StockHistory({ productId }: { productId: string }) {
  const { data: moves } = useQuery(stockHistoryQuery(productId))
  if (!moves?.length) return null
  return (
    <section aria-label="Stock history" className="flex flex-col gap-2">
      <span className="font-medium text-foreground">Stock history</span>
      <ul className="flex flex-col overflow-hidden rounded-[10px] border text-[13px]">
        {moves.slice(0, 20).map((m) => (
          <li key={m.id} className="flex items-baseline gap-3 border-b px-3 py-2 last:border-b-0">
            <span className={m.change > 0 ? 'w-10 shrink-0 text-success tabular-nums' : 'w-10 shrink-0 tabular-nums'}>
              {m.change > 0 ? `+${m.change}` : m.change}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {REASON[m.reason] ?? m.reason}
              {m.ref ? ` ${m.ref}` : ''}
              {m.variant !== 'Default' && <span className="text-muted-foreground"> · {m.variant}</span>}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {m.stockAfter} left · {format(new Date(m.at), 'd MMM, HH:mm')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
