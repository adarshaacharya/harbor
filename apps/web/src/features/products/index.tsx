import { type CatalogSourceItem, formatMoney, type ProductItem, type VariantInput, variantInput } from '@omni/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  Minus,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { SearchInput } from '@/components/data/search-input'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { sheetStatus } from '@/features/settings/connectors/sheet-page'
import { useAbility } from '@/hooks/use-ability'
import {
  catalogSourceQuery,
  createVariant,
  deleteProduct,
  productsQuery,
  syncSheet,
  updateProduct,
  updateVariant,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { ProductThumb } from './product-thumb'

const LOW_STOCK = 2

// List columns: chevron, product, variant chips (from 1100px), price, inventory, menu.
const ROW_GRID =
  'grid gap-x-3.5 grid-cols-[16px_minmax(240px,1.5fr)_190px_210px_24px] @min-[1100px]/products:grid-cols-[16px_minmax(260px,1.5fr)_minmax(200px,1fr)_210px_220px_24px] @min-[1700px]/products:grid-cols-[16px_minmax(320px,1.4fr)_minmax(320px,1.6fr)_230px_240px_24px]'
const CHIPS_COL = 'hidden @min-[1100px]/products:flex'
// Price ends right where Inventory starts, so it keeps clear space before it.
const PRICE_COL = 'pe-10 text-end'

type StockFilter = 'all' | 'low' | 'out'
type Variant = ProductItem['variants'][number]

const isOut = (v: Variant) => v.stock === 0
const isLow = (v: Variant) => v.stock > 0 && v.stock <= LOW_STOCK
const totalStock = (p: ProductItem) => p.variants.reduce((n, v) => n + v.stock, 0)
const matches = (f: StockFilter) => (p: ProductItem) => f === 'all' || p.variants.some(f === 'low' ? isLow : isOut)

function priceRange(p: ProductItem) {
  const prices = p.variants.map((v) => v.price)
  if (prices.length === 0) return '—'
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  return min === max ? formatMoney(min, p.currency) : `${formatMoney(min, p.currency)} – ${max.toLocaleString('en')}`
}

function productStats(products: ProductItem[], setFilter: (f: StockFilter) => void): Stat[] {
  const variants = products.flatMap((p) => p.variants)
  const units = variants.reduce((n, v) => n + v.stock, 0)
  const low = variants.filter(isLow).length
  const out = variants.filter(isOut).length
  const ok = variants.length - low - out
  const hidden = products.filter((p) => !p.active).length
  return [
    {
      label: 'Products',
      value: products.length,
      hint: `${variants.length} variants the AI can sell${hidden ? ` · ${hidden} hidden` : ''}`,
    },
    {
      label: 'Units in stock',
      value: units.toLocaleString('en'),
      hint: (
        <span className="flex flex-col gap-1.5">
          <span
            className="mt-1 flex h-1.5 gap-0.5 overflow-hidden rounded-full"
            role="img"
            aria-label={`${ok} variants healthy, ${low} low, ${out} out`}
          >
            <span className="bg-input" style={{ flex: ok }} />
            <span className="bg-warning" style={{ flex: low }} />
            <span className="bg-destructive" style={{ flex: out }} />
          </span>
          <span>
            {ok} variants healthy · {low} low · {out} out
          </span>
        </span>
      ),
    },
    {
      label: 'Low stock',
      value: low,
      hint: low ? `Variants with ${LOW_STOCK} or fewer left` : 'Nothing running low',
      tone: low ? 'warning' : 'default',
      onClick: () => setFilter('low'),
    },
    {
      label: 'Out of stock',
      value: out,
      hint: out ? 'The AI offers other sizes and colours' : 'Everything available',
      tone: out ? 'danger' : 'default',
      onClick: () => setFilter('out'),
    },
  ]
}

export function Products() {
  const { data: products = [], isPending, error } = useQuery(productsQuery)
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StockFilter>('all')
  const [openIds, setOpenIds] = useState<string[] | null>(null)
  const ability = useAbility()
  const canCreate = ability.can('create', 'Product')

  const query = search.trim().toLowerCase()
  const filtered = products.filter(
    (p) =>
      matches(filter)(p) &&
      (!query ||
        p.name.toLowerCase().includes(query) ||
        p.description?.toLowerCase().includes(query) ||
        p.variants.some((v) => v.label.toLowerCase().includes(query) || v.sku?.toLowerCase().includes(query))),
  )
  // Searching or filtering opens the matching products so the variant shows; otherwise the first is open.
  const isOpen = (p: ProductItem, i: number) =>
    openIds ? openIds.includes(p.id) : Boolean(query) || filter !== 'all' || i === 0
  const toggle = (id: string) =>
    setOpenIds((ids) => {
      const current = ids ?? filtered.filter(isOpen).map((p) => p.id)
      return current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
    })
  const { data: catalog } = useQuery({ ...catalogSourceQuery, retry: false })
  const sheet = catalog?.source?.spreadsheetId ? catalog.source : null
  const brandNew = !isPending && products.length === 0 && !sheet

  return (
    <div className="@container/products flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Products"
        description={
          sheet
            ? `From your Google Sheet · ${sheetStatus(sheet)}. Change products there.`
            : 'The catalogue the AI quotes from. It only offers prices and stock you keep here.'
        }
        actions={
          sheet ? (
            <SheetActions sheet={sheet} />
          ) : (
            canCreate &&
            !brandNew && (
              <Button onClick={() => navigate({ to: '/products/new' })} className="max-md:h-10">
                <Plus data-icon="inline-start" />
                <span className="md:hidden">Add</span>
                <span className="max-md:hidden">Add product</span>
              </Button>
            )
          )
        }
      />

      {isPending && <Skeleton className="mx-4 h-24 rounded-[10px] md:mx-7" />}
      {!isPending && products.length > 0 && (
        <StatStrip
          stats={productStats(products, (f) => {
            setFilter(f)
            setOpenIds(null)
          })}
        />
      )}

      {products.length > 0 && (
        <div className="sticky top-0 z-10 flex shrink-0 flex-col gap-2.5 bg-background px-4 pt-3 pb-2.5 md:flex-row md:items-center md:gap-3 md:px-7 md:pt-4 md:pb-3">
          <ViewTabs
            label="Stock"
            value={filter}
            onChange={(f) => {
              setFilter(f)
              setOpenIds(null)
            }}
            tabs={[
              { value: 'all', label: 'All products', count: products.length },
              { value: 'low', label: 'Low stock', count: products.filter(matches('low')).length },
              { value: 'out', label: 'Out of stock', count: products.filter(matches('out')).length },
            ]}
            className="-mx-4 px-4 md:mx-0 md:px-0.5"
          />
          <span className="hidden flex-1 md:block" />
          <SearchInput
            label="Search products"
            placeholder="Name, colour, size or SKU"
            value={search}
            onChange={(value) => {
              setSearch(value)
              setOpenIds(null)
            }}
            className="md:w-70"
          />
        </div>
      )}

      {error && <p className="px-7 py-5 text-destructive">Could not load products.</p>}

      {brandNew && (
        <div className="mx-4 my-1 flex flex-col items-center gap-5.5 rounded-[14px] border border-dashed border-input px-5 pt-14 pb-10 text-center md:mx-7 md:mb-7 md:pt-18 md:pb-14">
          <span className="flex size-12 items-center justify-center rounded-xl bg-muted text-foreground">
            <Package className="size-6" />
          </span>
          <div className="flex max-w-110 flex-col gap-1.5">
            <span className="text-base font-semibold text-foreground">Add your first product</span>
            <span className="text-pretty text-muted-foreground">
              Add what you sell, with a price and stock for each size or colour. The AI answers customers from this list
              and never quotes anything that isn’t here.
            </span>
          </div>
          {canCreate && (
            <Button onClick={() => navigate({ to: '/products/new' })}>
              <Plus data-icon="inline-start" />
              Add product
            </Button>
          )}
          <div className="mt-4 grid w-full max-w-170 gap-3 text-start sm:grid-cols-3">
            {[
              { k: 'Name and description', t: 'What it is', d: 'The AI matches “silk saree for a wedding” to it.' },
              { k: 'Variants', t: 'Size, colour, price', d: 'One row per option, each with its own price.' },
              { k: 'Stock', t: 'How many you have', d: 'Confirming an order takes it off automatically.' },
            ].map((n) => (
              <div key={n.k} className="flex flex-col gap-1 rounded-[10px] bg-sidebar px-3.5 py-3">
                <span className="text-xs font-semibold text-muted-foreground">{n.k}</span>
                <span className="font-medium text-foreground">{n.t}</span>
                <span className="text-xs text-muted-foreground">{n.d}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isPending && products.length > 0 && filtered.length === 0 && (
        <p className="py-16 text-center text-muted-foreground">
          {query ? `No products match “${search}”.` : 'No products in this view.'}
        </p>
      )}

      {filtered.length > 0 && (
        <>
          <div className="hidden @min-[860px]/products:block">
            <div className={cn(ROW_GRID, 'h-8.5 items-center border-y px-7 text-xs text-muted-foreground')}>
              <span />
              <span>Product</span>
              <span className={CHIPS_COL}>Variants</span>
              <span className={PRICE_COL}>Price</span>
              <span>Inventory</span>
              <span />
            </div>
            {filtered.map((p, i) => (
              <ProductRow
                key={p.id}
                product={p}
                open={isOpen(p, i)}
                onToggle={() => toggle(p.id)}
                onEdit={() => navigate({ to: '/products/$productId', params: { productId: p.id } })}
              />
            ))}
          </div>
          <ul className="flex flex-col gap-2.5 px-4 pb-4 md:px-7 @min-[860px]/products:hidden">
            {filtered.map((p, i) => (
              <ProductCardMobile
                key={p.id}
                product={p}
                open={isOpen(p, i)}
                onToggle={() => toggle(p.id)}
                onEdit={() => navigate({ to: '/products/$productId', params: { productId: p.id } })}
              />
            ))}
          </ul>
          <div className="h-18 shrink-0" />
        </>
      )}
    </div>
  )
}

/** Open the sheet the products come from, or sync it now. */
function SheetActions({ sheet }: { sheet: CatalogSourceItem }) {
  const queryClient = useQueryClient()
  const canSync = useAbility().can('update', 'Workspace')
  const sync = useMutation({
    mutationFn: syncSheet,
    onSuccess: (next) => queryClient.setQueryData(catalogSourceQuery.queryKey, next),
    onError: (err) => toast.error(err.message),
  })
  // Products refresh once a sync finishes.
  const [wasSyncing, setWasSyncing] = useState(sheet.syncing)
  if (wasSyncing !== sheet.syncing) {
    setWasSyncing(sheet.syncing)
    if (!sheet.syncing) void queryClient.invalidateQueries({ queryKey: productsQuery.queryKey })
  }
  return (
    <span className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground max-lg:hidden">From your sheet · {sheetStatus(sheet)}</span>
      {canSync && (
        <Button
          variant="outline"
          disabled={sheet.syncing || sync.isPending}
          onClick={() => sync.mutate()}
          className="max-md:h-10"
        >
          <RefreshCw data-icon="inline-start" className={cn(sheet.syncing && 'animate-spin')} />
          Sync now
        </Button>
      )}
      {sheet.editUrl && (
        <Button asChild className="max-md:h-10">
          <a href={sheet.editUrl} target="_blank" rel="noreferrer">
            Open sheet
            <ExternalLink data-icon="inline-end" />
          </a>
        </Button>
      )}
    </span>
  )
}

function StockDots({ product }: { product: ProductItem }) {
  return (
    <span className="mt-1 flex gap-0.5" aria-hidden="true">
      {product.variants.map((v) => (
        <span
          key={v.id}
          title={`${v.label}: ${v.stock}`}
          className={cn('h-1 w-3.5 rounded-full', isOut(v) ? 'bg-destructive' : isLow(v) ? 'bg-warning' : 'bg-input')}
        />
      ))}
    </span>
  )
}

function InventorySummary({ product }: { product: ProductItem }) {
  const total = totalStock(product)
  const out = product.variants.filter(isOut).length
  const low = product.variants.filter(isLow).length
  const n = product.variants.length
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate tabular-nums">
        <span className={total === 0 ? 'font-semibold text-destructive' : 'font-medium text-foreground'}>
          {total === 0 ? 'Out of stock' : `${total} in stock`}
        </span>
        {n > 1 && <span className="text-muted-foreground"> · {n} variants</span>}
        {total > 0 && (out > 0 || low > 0) && (
          <span className={out > 0 ? 'text-destructive' : 'text-warning-foreground'}>
            {out > 0 ? ` · ${out} sold out` : ` · ${low} running low`}
          </span>
        )}
      </span>
      <StockDots product={product} />
    </span>
  )
}

function VariantChips({ product, max }: { product: ProductItem; max: number }) {
  const shown = product.variants.slice(0, max)
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {shown.map((v) => (
        <span
          key={v.id}
          className={cn(
            'rounded-[5px] border px-1.5 text-[11px] leading-[18px] whitespace-nowrap text-foreground',
            isOut(v) && 'text-faint-foreground line-through',
          )}
        >
          {v.label}
        </span>
      ))}
      {product.variants.length > max && (
        <span className="text-[11px] leading-[18px] text-muted-foreground">+{product.variants.length - max}</span>
      )}
    </span>
  )
}

/** The ⋯ menu: edit details, hide from the AI, delete. */
function ProductMenu({ product, onEdit }: { product: ProductItem; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const [confirming, setConfirming] = useState(false)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['products'] })
  const visibility = useMutation({
    mutationFn: () => updateProduct(product.id, { active: !product.active }),
    onSuccess: (p) => {
      toast.success(p.active ? `The AI can offer ${p.name} again` : `${p.name} is hidden from the AI`)
      refresh()
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteProduct(product.id),
    onSuccess: () => {
      toast.success(`Deleted ${product.name}`)
      refresh()
    },
  })
  if (!ability.can('update', 'Product')) return <span />

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Actions for ${product.name}`}
            className="size-7 text-muted-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={onEdit}>
            <Pencil />
            {product.synced ? 'Edit photos' : 'Edit details and photos'}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => visibility.mutate()}>
            {product.active ? <EyeOff /> : <Eye />}
            {product.active ? 'Hide from the AI' : 'Show to the AI'}
          </DropdownMenuItem>
          {ability.can('delete', 'Product') && !product.synced && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                <Trash2 />
                Delete product
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {product.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The AI stops offering it right away. Past orders keep their item names and prices. To pause it instead,
              hide it from the AI.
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
    </>
  )
}

function ProductName({ product }: { product: ProductItem }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate font-medium text-foreground">{product.name}</span>
      {!product.active && (
        <span className="shrink-0 rounded-[5px] bg-muted px-1.5 text-[11px] leading-[18px] font-medium text-muted-foreground">
          Hidden from AI
        </span>
      )}
    </span>
  )
}

function ProductRow({
  product,
  open,
  onToggle,
  onEdit,
}: {
  product: ProductItem
  open: boolean
  onToggle: () => void
  onEdit: () => void
}) {
  const panelId = `variants-${product.id}`
  return (
    <div className="border-b">
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the chevron button inside is the keyboard control */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click anywhere on the row is a shortcut */}
      <div
        onClick={onToggle}
        className={cn(
          ROW_GRID,
          'min-h-16 cursor-pointer items-center px-7 py-2.5 transition-colors hover:bg-accent',
          open && 'bg-accent',
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`${open ? 'Hide' : 'Show'} variants of ${product.name}`}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
          className="flex text-faint-foreground outline-none focus-visible:text-foreground"
        >
          <ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} />
        </button>
        <span className="flex min-w-0 items-center gap-3.5">
          <ProductThumb name={product.name} src={product.images[0]} className="size-11 rounded-lg" />
          <span className="flex min-w-0 flex-col">
            <ProductName product={product} />
            <span className="truncate text-muted-foreground">
              {product.description || <span className="text-faint-foreground">No description</span>}
            </span>
          </span>
        </span>
        <span className={cn(CHIPS_COL, 'min-w-0')}>
          <VariantChips product={product} max={6} />
        </span>
        <span className={cn(PRICE_COL, 'whitespace-nowrap text-foreground tabular-nums')}>{priceRange(product)}</span>
        <InventorySummary product={product} />
        <span className="flex justify-end">
          <ProductMenu product={product} onEdit={onEdit} />
        </span>
      </div>

      {open && (
        <div id={panelId} className="border-t bg-sidebar/60 pb-2">
          <div className={cn(ROW_GRID, 'h-8 items-center px-7 text-xs text-muted-foreground')}>
            <span />
            <span className="ps-14.5">Variant</span>
            <span className={CHIPS_COL}>SKU</span>
            <span className={PRICE_COL}>Price</span>
            <span>Stock</span>
            <span />
          </div>
          {product.variants.map((v) => (
            <VariantRow key={v.id} product={product} variant={v} />
          ))}
          {!product.synced && <AddVariant product={product} inline />}
        </div>
      )}
    </div>
  )
}

function VariantRow({ product, variant }: { product: ProductItem; variant: Variant }) {
  return (
    <div className={cn(ROW_GRID, 'min-h-10 items-center px-7')}>
      <span />
      <span className="truncate ps-14.5 text-foreground">{variant.label}</span>
      <span className={cn(CHIPS_COL, 'truncate font-mono text-xs text-muted-foreground')}>{variant.sku || '—'}</span>
      <span className={cn(PRICE_COL, 'whitespace-nowrap tabular-nums')}>
        {formatMoney(variant.price, product.currency)}
      </span>
      <StockStepper product={product} variant={variant} />
      <span />
    </div>
  )
}

/** − count + for one variant. Saves on each step, or on Enter/blur after typing a number. */
export function StockStepper({
  product,
  variant,
  large = false,
}: {
  product: ProductItem
  variant: Variant
  large?: boolean
}) {
  const queryClient = useQueryClient()
  const canUpdate = useAbility().can('update', 'Product')
  const [draft, setDraft] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (stock: number) => updateVariant(product.id, variant.id, { stock }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['products'] }),
    onError: (err) => toast.error(err.message),
    onSettled: () => setDraft(null),
  })
  const value = draft ?? String(save.isPending ? (save.variables ?? variant.stock) : variant.stock)

  function commit(next = Number(draft)) {
    if (Number.isInteger(next) && next >= 0 && next !== variant.stock) save.mutate(next)
    else setDraft(null)
  }

  const flag = isOut(variant) ? 'Sold out' : isLow(variant) ? 'Low' : null
  // Stock of a synced product changes in its sheet.
  if (product.synced) {
    return (
      <span className="flex items-center gap-2" title="Change stock in your sheet">
        <span className={cn('font-medium tabular-nums', large && 'text-base')}>{variant.stock}</span>
        {flag && !large && (
          <span className={cn('text-xs', isOut(variant) ? 'text-destructive' : 'text-warning-foreground')}>{flag}</span>
        )}
      </span>
    )
  }
  return (
    <span className="flex items-center gap-2">
      <span className={cn('flex items-center rounded-lg border bg-background', large ? 'h-10' : 'h-7')}>
        <button
          type="button"
          aria-label={`One less ${variant.label}`}
          disabled={!canUpdate || variant.stock === 0}
          onClick={() => commit(variant.stock - 1)}
          className={cn(
            'flex h-full items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-35',
            large ? 'w-10' : 'w-7',
          )}
        >
          <Minus className={large ? 'size-4' : 'size-3'} />
        </button>
        <input
          aria-label={`Stock for ${variant.label}`}
          value={value}
          inputMode="numeric"
          disabled={!canUpdate}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onBlur={() => draft !== null && commit()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className={cn(
            'h-full bg-transparent text-center font-medium tabular-nums outline-none',
            large ? 'w-10 text-base' : 'w-8',
          )}
        />
        <button
          type="button"
          aria-label={`One more ${variant.label}`}
          disabled={!canUpdate}
          onClick={() => commit(variant.stock + 1)}
          className={cn(
            'flex h-full items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-35',
            large ? 'w-10' : 'w-7',
          )}
        >
          <Plus className={large ? 'size-4' : 'size-3'} />
        </button>
      </span>
      {save.isPending ? (
        <Spinner className="size-3.5" />
      ) : (
        flag &&
        !large && (
          <span
            className={cn(
              'flex items-center gap-1.5 text-xs',
              isOut(variant) ? 'text-destructive' : 'text-warning-foreground',
            )}
          >
            <span className={cn('size-1.5 rounded-full', isOut(variant) ? 'bg-destructive' : 'bg-warning')} />
            {flag}
          </span>
        )
      )}
    </span>
  )
}

// The server's rules for a new variant. Price and stock are typed as text.
const variantForm = z.object({
  label: variantInput.shape.label.unwrap(),
  sku: variantInput.shape.sku.unwrap(),
  price: z.string().min(1, 'Enter a price').transform(Number).pipe(variantInput.shape.price),
  stock: z
    .string()
    .transform((v) => Number(v) || 0)
    .pipe(variantInput.shape.stock.unwrap()),
})

/** Adds a variant: a row under the table's own column headers on desktop, a labelled card on phones. */
function AddVariant({ product, inline = false }: { product: ProductItem; inline?: boolean }) {
  const queryClient = useQueryClient()
  const canCreate = useAbility().can('create', 'Product')
  const [adding, setAdding] = useState(false)
  const id = useId()
  const save = useMutation({
    mutationFn: (body: VariantInput) => createVariant(product.id, body),
    onSuccess: (_, body) => {
      toast.success(`Added ${body.label} to ${product.name}`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      setAdding(false)
    },
    onError: (err) => toast.error(err.message),
  })
  const form = useAppForm({
    defaultValues: { label: '', sku: '', price: String(product.variants.at(-1)?.price ?? ''), stock: '0' },
    validators: { onChange: variantForm },
    onSubmit: async ({ value, formApi }) => {
      await save.mutateAsync({
        label: value.label.trim(),
        sku: value.sku.trim() || undefined,
        price: Number(value.price),
        stock: Number(value.stock) || 0,
      })
      formApi.reset({ ...value, label: '', sku: '', stock: '0' })
    },
  })
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)
  if (!canCreate) return null

  const invalid = (meta: { isBlurred: boolean; isValid: boolean }) => (meta.isBlurred || submitted) && !meta.isValid

  if (!adding)
    return (
      <div className="px-7 pt-1 ps-[calc(1.75rem+16px+12px+58px)] max-md:px-4">
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex h-7 items-center gap-1.25 font-medium text-muted-foreground hover:text-foreground"
        >
          <Plus className="size-3" />
          Add variant
        </button>
      </div>
    )

  const submit = <form.SubmitButton size="sm">Add variant</form.SubmitButton>
  const cancel = (
    <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
      Cancel
    </Button>
  )

  if (inline)
    return (
      <form.AppForm>
        <form
          onSubmit={submitWith(form)}
          noValidate
          onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
          className="pb-1"
        >
          <div className={cn(ROW_GRID, 'min-h-12 items-center px-7')}>
            <span />
            <span className="ps-14.5">
              <form.Field name="label">
                {(field) => (
                  <Input
                    autoFocus
                    aria-label="Variant name"
                    placeholder="Name, e.g. Blue / L"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    aria-invalid={invalid(field.state.meta)}
                    className="h-8 max-w-72 bg-background"
                  />
                )}
              </form.Field>
            </span>
            <span className={CHIPS_COL}>
              <form.Field name="sku">
                {(field) => (
                  <Input
                    aria-label="SKU"
                    placeholder="Optional"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value.toUpperCase())}
                    aria-invalid={invalid(field.state.meta)}
                    className="h-8 max-w-44 bg-background font-mono text-xs"
                  />
                )}
              </form.Field>
            </span>
            <span className="relative flex justify-end pe-10">
              <form.Field name="price">
                {(field) => (
                  <Input
                    aria-label={`Price in ${product.currency}`}
                    inputMode="decimal"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                    aria-invalid={invalid(field.state.meta)}
                    className="h-8 max-w-36 bg-background ps-11 text-end tabular-nums"
                  />
                )}
              </form.Field>
              <span className="pointer-events-none absolute inset-y-0 end-10 flex w-36 items-center ps-2.5 text-xs text-muted-foreground">
                {product.currency}
              </span>
            </span>
            <span>
              <form.Field name="stock">
                {(field) => (
                  <Input
                    aria-label="Stock"
                    inputMode="numeric"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value.replace(/\D/g, ''))}
                    aria-invalid={invalid(field.state.meta)}
                    className="h-8 w-20 bg-background text-end tabular-nums"
                  />
                )}
              </form.Field>
            </span>
            <span />
          </div>
          <div className={cn(ROW_GRID, 'items-center px-7')}>
            <div className="col-[2/-1] flex items-center justify-between gap-4 ps-14.5">
              <p className="text-xs text-muted-foreground">
                The AI offers this name to customers. Enter adds it, Esc cancels.
              </p>
              <span className="flex gap-2">
                {cancel}
                {submit}
              </span>
            </div>
          </div>
        </form>
      </form.AppForm>
    )

  const field = 'flex flex-col gap-1.5 text-xs font-medium text-muted-foreground'
  return (
    <form.AppForm>
      <form
        onSubmit={submitWith(form)}
        noValidate
        onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
        className="mx-4 mt-2 mb-1 rounded-xl border bg-background p-4 shadow-xs"
      >
        <p className="font-medium text-foreground">New variant of {product.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          One size, colour or style. The AI offers it to customers by this name.
        </p>
        <div className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1fr)_88px]">
          <form.Field name="label">
            {(f) => (
              <div className={cn(field, 'max-sm:col-span-2')}>
                <label htmlFor={`${id}-name`}>Name</label>
                <Input
                  id={`${id}-name`}
                  autoFocus
                  placeholder="e.g. Blue / L"
                  value={f.state.value}
                  onBlur={f.handleBlur}
                  onChange={(e) => f.handleChange(e.target.value)}
                  aria-invalid={invalid(f.state.meta)}
                  className="h-9 text-sm font-normal text-foreground"
                />
              </div>
            )}
          </form.Field>
          <form.Field name="sku">
            {(f) => (
              <div className={cn(field, 'max-sm:col-span-2')}>
                <label htmlFor={`${id}-sku`}>
                  SKU <span className="font-normal text-faint-foreground">· optional</span>
                </label>
                <Input
                  id={`${id}-sku`}
                  placeholder="KRT-BLU-L"
                  value={f.state.value}
                  onBlur={f.handleBlur}
                  onChange={(e) => f.handleChange(e.target.value.toUpperCase())}
                  aria-invalid={invalid(f.state.meta)}
                  className="h-9 font-mono text-xs font-normal text-foreground"
                />
              </div>
            )}
          </form.Field>
          <form.Field name="price">
            {(f) => (
              <div className={field}>
                <label htmlFor={`${id}-price`}>Price</label>
                <span className="relative flex">
                  <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-xs font-normal text-muted-foreground">
                    {product.currency}
                  </span>
                  <Input
                    id={`${id}-price`}
                    inputMode="decimal"
                    value={f.state.value}
                    onBlur={f.handleBlur}
                    onChange={(e) => f.handleChange(e.target.value.replace(/[^\d.]/g, ''))}
                    aria-invalid={invalid(f.state.meta)}
                    className="h-9 ps-12 text-end text-sm font-normal text-foreground tabular-nums"
                  />
                </span>
              </div>
            )}
          </form.Field>
          <form.Field name="stock">
            {(f) => (
              <div className={field}>
                <label htmlFor={`${id}-stock`}>In stock</label>
                <Input
                  id={`${id}-stock`}
                  inputMode="numeric"
                  value={f.state.value}
                  onBlur={f.handleBlur}
                  onChange={(e) => f.handleChange(e.target.value.replace(/\D/g, ''))}
                  aria-invalid={invalid(f.state.meta)}
                  className="h-9 text-end text-sm font-normal text-foreground tabular-nums"
                />
              </div>
            )}
          </form.Field>
        </div>
        <div className="mt-4 flex items-center justify-end gap-2">
          {cancel}
          {submit}
        </div>
      </form>
    </form.AppForm>
  )
}

function ProductCardMobile({
  product,
  open,
  onToggle,
  onEdit,
}: {
  product: ProductItem
  open: boolean
  onToggle: () => void
  onEdit: () => void
}) {
  const total = totalStock(product)
  const out = product.variants.filter(isOut).length
  const low = product.variants.filter(isLow).length
  return (
    <li className="overflow-hidden rounded-xl border bg-background">
      <div className="flex items-start gap-3 p-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-start gap-3 text-start"
        >
          <ProductThumb name={product.name} src={product.images[0]} className="size-14 rounded-[10px]" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <ProductName product={product} />
            <span className="text-foreground tabular-nums">{priceRange(product)}</span>
            <span className="text-xs tabular-nums">
              <span className={total === 0 ? 'font-semibold text-destructive' : 'text-foreground'}>
                {total === 0 ? 'Out of stock' : `${total} in stock`}
              </span>
              {product.variants.length > 1 && (
                <span className="text-muted-foreground"> · {product.variants.length} variants</span>
              )}
              {total > 0 && (out > 0 || low > 0) && (
                <span className={out ? 'text-destructive' : 'text-warning-foreground'}>
                  {out ? ` · ${out} sold out` : ` · ${low} running low`}
                </span>
              )}
            </span>
            <span className="mt-1.5">
              <VariantChips product={product} max={4} />
            </span>
          </span>
          <ChevronDown
            className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          />
        </button>
        <ProductMenu product={product} onEdit={onEdit} />
      </div>
      {open && (
        <div className="border-t bg-sidebar/60">
          <ul className="divide-y">
            {product.variants.map((v) => (
              <li key={v.id} className="flex items-center gap-3 px-3 py-2">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-1.5 truncate text-foreground">
                    {(isOut(v) || isLow(v)) && (
                      <span
                        className={cn('size-1.5 shrink-0 rounded-full', isOut(v) ? 'bg-destructive' : 'bg-warning')}
                      />
                    )}
                    {v.label}
                  </span>
                  <span className="truncate text-xs text-muted-foreground tabular-nums">
                    {formatMoney(v.price, product.currency)}
                    {v.sku && <span className="font-mono"> · {v.sku}</span>}
                  </span>
                </span>
                <StockStepper product={product} variant={v} large />
              </li>
            ))}
          </ul>
          <div className="pb-2">{!product.synced && <AddVariant product={product} />}</div>
        </div>
      )}
    </li>
  )
}
