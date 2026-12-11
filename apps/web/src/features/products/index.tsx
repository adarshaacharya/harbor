import {
  type CatalogSourceItem,
  formatMoney,
  LOW_STOCK,
  type ProductItem,
  type ProductsSummary,
  type VariantInput,
  variantInput,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useDebouncedCallback } from '@tanstack/react-pacer'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { Column, ColumnDef } from '@tanstack/react-table'
import {
  Camera,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  ListChecks,
  type LucideIcon,
  Minus,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TrendingUp,
  Truck,
} from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { SearchInput } from '@/components/data/search-input'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { ViewTabs } from '@/components/data/view-tabs'
import { DataTable } from '@/components/data-table/data-table'
import { DataTableColumnHeader, DataTableFilterChips } from '@/components/data-table/data-table-column-header'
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
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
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
import { openAssistant } from '@/features/assistant/open'
import { sourceWord, syncStatus } from '@/features/settings/connectors/sheet-page'
import { useAbility } from '@/hooks/use-ability'
import { useDataTable } from '@/hooks/use-data-table'
import {
  catalogSourceQuery,
  createVariant,
  deleteProduct,
  productsSummaryQuery,
  productsTableQuery,
  syncSheet,
  updateProduct,
  updateVariant,
  workspaceQuery,
} from '@/lib/api'
import type { DataTableFeatures } from '@/lib/data-table-features'
import { toTableQuery } from '@/lib/data-table-query'
import { prefetch } from '@/lib/prefetch'
import { cn } from '@/lib/utils'
import { savedToast } from '../changes/undo'
import { FillDetails } from './details'
import { PhotoDrafts } from './photo-drafts'
import { PriceIdeas } from './price-ideas'
import { ProductThumb } from './product-thumb'
import { Stocktake } from './stocktake'

const PAGE_SIZE = 50

// List columns: chevron, product, variant chips (from 1100px), price, inventory, menu.
const ROW_GRID =
  'grid gap-x-3.5 grid-cols-[16px_minmax(240px,1.5fr)_190px_210px_24px] @min-[1100px]/products:grid-cols-[16px_minmax(260px,1.5fr)_minmax(200px,1fr)_210px_220px_24px] @min-[1700px]/products:grid-cols-[16px_minmax(320px,1.4fr)_minmax(320px,1.6fr)_230px_240px_24px]'
const CHIPS_COL = 'hidden @min-[1100px]/products:flex'
// Price ends right where Inventory starts, so it keeps clear space before it.
const _PRICE_COL = 'pe-10 text-end'

type StockFilter = 'all' | 'low' | 'out' | 'soon'
type Variant = ProductItem['variants'][number]

const isOut = (v: Variant) => v.stock === 0
const isLow = (v: Variant) => v.stock > 0 && v.stock <= LOW_STOCK
const totalStock = (p: ProductItem) => p.variants.reduce((n, v) => n + v.stock, 0)
const _matches = (f: StockFilter) => (p: ProductItem) => f === 'all' || p.variants.some(f === 'low' ? isLow : isOut)

function priceRange(p: ProductItem) {
  const prices = p.variants.map((v) => v.price)
  if (prices.length === 0) return '—'
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  return min === max ? formatMoney(min, p.currency) : `${formatMoney(min, p.currency)} – ${max.toLocaleString('en')}`
}

/** Low and out count products, as their tabs list them; the variants behind them are in the hints and the bar. */
function productStats(sum: ProductsSummary, setFilter: (f: StockFilter) => void): Stat[] {
  const { units, variants } = sum
  const hidden = sum.products - sum.forSale
  const low = sum.lowVariants
  const out = sum.outVariants
  const ok = variants - low - out
  const variantsWord = (n: number) => `${n} ${n === 1 ? 'variant' : 'variants'}`
  return [
    {
      label: 'For sale',
      value: sum.forSale,
      hint: hidden ? `${hidden} hidden from the AI` : 'The AI can sell them all',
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
      value: sum.lowProducts,
      hint: low ? `${variantsWord(low)} with ${LOW_STOCK} or fewer left` : 'Nothing running low',
      tone: low ? 'warning' : 'default',
      onClick: () => setFilter('low'),
    },
    {
      label: 'Out of stock',
      value: sum.outProducts,
      hint: out ? `${variantsWord(out)} sold out` : 'Everything available',
      tone: out ? 'danger' : 'default',
      onClick: () => setFilter('out'),
    },
  ]
}

/** The table before anyone pages, sorts or filters. */
const FIRST_PAGE = { pagination: { pageIndex: 0, pageSize: PAGE_SIZE }, sorting: [], columnFilters: [] }

/** What Products shows first, for its route loader; the table's first page only when the URL holds no table state. */
export function preloadProducts(queryClient: QueryClient, tableInUrl: boolean) {
  prefetch(queryClient, productsSummaryQuery, workspaceQuery)
  if (!tableInUrl) prefetch(queryClient, productsTableQuery(toTableQuery(FIRST_PAGE)))
}

export function Products() {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StockFilter>('all')
  // Which products show their sizes. Untouched ones open while searching or on a stock tab, so the size shows.
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const ability = useAbility()
  const canCreate = ability.can('create', 'Product')
  const canUpdate = ability.can('update', 'Product')
  const { data: summary } = useQuery(productsSummaryQuery)
  const { data: catalog } = useQuery({ ...catalogSourceQuery, retry: false })
  const sheet = catalog?.source?.spreadsheetId ? catalog.source : null
  const { data: workspace } = useQuery(workspaceQuery)
  const [fromPhotos, setFromPhotos] = useState(false)
  const [counting, setCounting] = useState(false)
  const [filling, setFilling] = useState(false)

  const [rows, setRows] = useState<ProductItem[]>([])
  const [rowCount, setRowCount] = useState(0)
  const isOpen = (p: ProductItem) => toggled[p.id] ?? (Boolean(query) || filter !== 'all')
  const toggle = (p: ProductItem) => setToggled((t) => ({ ...t, [p.id]: !isOpen(p) }))
  const onEdit = (p: ProductItem) => navigate({ to: '/products/$productId', params: { productId: p.id } })
  const columns = useMemo(
    () => productColumns((p) => navigate({ to: '/products/$productId', params: { productId: p.id } })),
    [navigate],
  )
  const { table, state } = useDataTable({
    mode: 'server',
    pageCount: Math.max(1, Math.ceil(rowCount / PAGE_SIZE)),
    rowCount,
    data: rows,
    columns,
    getRowId: (p) => p.id,
    initialState: FIRST_PAGE,
  })
  const debounceSearch = useDebouncedCallback(
    (value: string) => {
      setQuery(value)
      setToggled({})
      table.setPageIndex(0)
    },
    { key: 'product-search', wait: 300 },
  )
  const { data, isPending, isFetching, error } = useQuery(
    productsTableQuery(toTableQuery(state, query), filter === 'all' ? undefined : filter),
  )
  useEffect(() => {
    if (!data) return
    setRows(data.rows)
    setRowCount(data.rowCount)
  }, [data])
  const pickFilter = (f: StockFilter) => {
    setFilter(f)
    setToggled({})
    table.setPageIndex(0)
  }
  const shown = data?.rows ?? []
  const total = summary?.products ?? 0
  const brandNew = summary !== undefined && total === 0 && !sheet
  const narrowed = Boolean(query) || filter !== 'all' || state.columnFilters.length > 0
  const emptyState = (
    <span className="flex flex-col items-center gap-1 py-6">
      <span className="font-medium text-foreground">{narrowed ? 'No products match' : 'No products yet'}</span>
      <span>{narrowed ? 'Try another search, tab or filter.' : 'Add a product to start selling.'}</span>
    </span>
  )

  return (
    <div className="@container/products flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Products"
        description={
          sheet
            ? `From your ${sheet.kind === 'woocommerce' ? 'WooCommerce store' : sheet.kind === 'shopify' ? 'Shopify store' : 'Google Sheet'} · ${syncStatus(sheet)}. Change products there.`
            : 'The catalogue the AI quotes from. It only offers prices and stock you keep here.'
        }
        actions={
          <>
            <PageLinks
              links={[
                { label: 'Trends', icon: TrendingUp, to: '/products/trends' },
                { label: 'Suppliers', icon: Truck, to: '/products/suppliers' },
                ...(canUpdate && total > 0
                  ? [
                      { label: 'Fill in details', icon: ListChecks, onSelect: () => setFilling(true) },
                      { label: 'Count stock', icon: ClipboardList, onSelect: () => setCounting(true) },
                    ]
                  : []),
              ]}
            />
            {sheet ? (
              <SheetActions sheet={sheet} />
            ) : (
              canCreate &&
              !brandNew && (
                <>
                  <Button variant="outline" onClick={() => setFromPhotos(true)} className="max-md:h-10">
                    <Camera data-icon="inline-start" />
                    From photos
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => openAssistant('Add the products from this price list: ')}
                    className="max-md:hidden"
                  >
                    <FileText data-icon="inline-start" />
                    From a list
                  </Button>
                  <Button onClick={() => navigate({ to: '/products/new' })} className="max-md:h-10">
                    <Plus data-icon="inline-start" />
                    <span className="md:hidden">Add</span>
                    <span className="max-md:hidden">Add product</span>
                  </Button>
                </>
              )
            )}
          </>
        }
      />

      <Dialog open={fromPhotos} onOpenChange={setFromPhotos}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>Add from photos</DialogTitle>
          {workspace && (
            <PhotoDrafts
              currency={workspace.currency}
              onSaved={(count) => {
                toast.success(`Added ${count} ${count === 1 ? 'product' : 'products'}`)
                setFromPhotos(false)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Stocktake open={counting} onClose={() => setCounting(false)} />
      <FillDetails open={filling} onClose={() => setFilling(false)} />

      {!summary && <Skeleton className="mx-4 mt-3 h-24 shrink-0 rounded-[10px] md:mx-6" />}
      {summary && total > 0 && <StatStrip stats={productStats(summary, pickFilter)} />}
      <PriceIdeas />

      {total > 0 && (
        <div className="flex shrink-0 flex-col gap-2.5 px-4 pt-3 pb-2 md:flex-row md:items-center md:gap-3 md:px-6">
          <ViewTabs
            label="Stock"
            value={filter}
            onChange={pickFilter}
            tabs={[
              { value: 'all', label: 'All products', count: total },
              { value: 'low', label: 'Low stock', count: summary?.lowProducts },
              { value: 'out', label: 'Out of stock', count: summary?.outProducts },
              ...(summary?.soonProducts
                ? [{ value: 'soon' as const, label: 'Runs out soon', count: summary.soonProducts }]
                : []),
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
              debounceSearch(value)
            }}
            className="md:w-70"
          />
        </div>
      )}
      {total > 0 && <DataTableFilterChips table={table} className="px-4 pb-2 md:px-6" />}

      {error && <p className="px-6 py-5 text-destructive">Could not load products.</p>}

      {brandNew && <BrandNew canCreate={canCreate} onAdd={() => navigate({ to: '/products/new' })} />}

      {!brandNew && (
        <>
          {/* Desktop: the table; a product opens to show its sizes. */}
          <div className="hidden px-6 pb-6 @min-[860px]/products:block">
            <DataTable
              table={table}
              aria-label="Products"
              onRowClick={toggle}
              isExpanded={isOpen}
              renderExpanded={(p) => <VariantsPanel product={p} onEdit={() => onEdit(p)} />}
              empty={emptyState}
              noun={['product', 'products']}
              loading={isPending}
              pending={isFetching && !isPending}
            />
          </div>
          {/* Phones: one card per product, from the same page of results. */}
          <ul className="flex flex-col gap-2.5 px-4 pb-4 md:px-6 @min-[860px]/products:hidden">
            {shown.length === 0 && !isPending && (
              <li className="py-10 text-center text-muted-foreground">{emptyState}</li>
            )}
            {shown.map((p) => (
              <ProductCardMobile
                key={p.id}
                product={p}
                open={isOpen(p)}
                onToggle={() => toggle(p)}
                onEdit={() => onEdit(p)}
              />
            ))}
          </ul>
          <div className="h-18 shrink-0" />
        </>
      )}
    </div>
  )
}

/** The products table: what each column shows, sorts by and filters on (filtered on the server). */
function productColumns(onEdit: (p: ProductItem) => void): ColumnDef<DataTableFeatures, ProductItem>[] {
  const head =
    (label: string, align: 'start' | 'end' = 'start') =>
    ({ column }: { column: Column<DataTableFeatures, ProductItem> }) => (
      <DataTableColumnHeader column={column} label={label} align={align} />
    )
  return [
    {
      id: 'expand',
      size: 32,
      enableSorting: false,
      header: () => <span className="sr-only">Sizes</span>,
      cell: () => (
        <ChevronRight className="size-4 text-faint-foreground transition-transform group-data-[expanded=true]/row:rotate-90" />
      ),
    },
    {
      id: 'name',
      accessorKey: 'name',
      header: head('Product'),
      size: 320,
      meta: { label: 'Name', variant: 'text' },
      enableColumnFilter: true,
      cell: ({ row }) => {
        const p = row.original
        return (
          <span className="flex min-w-0 items-center gap-3">
            <ProductThumb name={p.name} src={p.images[0]} className="size-9 rounded-lg" />
            <span className="flex min-w-0 flex-col leading-tight">
              <ProductName product={p} />
              <span className="truncate text-xs text-muted-foreground">{p.category || p.description || ''}</span>
            </span>
          </span>
        )
      },
    },
    {
      id: 'variants',
      accessorFn: (p) => p.variants.length,
      header: head('Variants'),
      size: 240,
      meta: { label: 'Variants', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => <VariantChips product={row.original} max={5} />,
    },
    {
      id: 'category',
      accessorKey: 'category',
      header: head('Category'),
      size: 130,
      meta: { label: 'Category', variant: 'text' },
      enableColumnFilter: true,
      cell: ({ row }) => <span className="block truncate text-muted-foreground">{row.original.category || '—'}</span>,
    },
    {
      id: 'price',
      accessorFn: (p) => Math.min(...p.variants.map((v) => v.price)),
      header: head('Price', 'end'),
      size: 170,
      meta: { label: 'Price', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => (
        <span className="block text-end whitespace-nowrap tabular-nums">{priceRange(row.original)}</span>
      ),
    },
    {
      id: 'stock',
      accessorFn: (p) => totalStock(p),
      header: head('Inventory'),
      size: 220,
      meta: { label: 'Stock', variant: 'number' },
      enableColumnFilter: true,
      cell: ({ row }) => <InventorySummary product={row.original} />,
    },
    {
      id: 'actions',
      size: 44,
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex justify-end">
          <ProductMenu product={row.original} onEdit={() => onEdit(row.original)} />
        </span>
      ),
    },
  ]
}

/** A product's sizes, opened under its row: price and stock change in place (unless it comes from a sheet). */
function VariantsPanel({ product, onEdit }: { product: ProductItem; onEdit: () => void }) {
  return (
    <div className="max-w-215 py-1.5 ps-12 pe-4">
      <div className="grid grid-cols-[minmax(160px,1fr)_140px_140px_220px] items-center gap-x-4 px-2 text-xs text-muted-foreground">
        <span className="h-7 leading-7">Variant</span>
        <span>SKU</span>
        <span className="text-end">Price</span>
        <span>Stock</span>
      </div>
      {product.variants.map((v) => (
        <div
          key={v.id}
          className="grid min-h-10 grid-cols-[minmax(160px,1fr)_140px_140px_220px] items-center gap-x-4 rounded-md px-2 hover:bg-background/70"
        >
          <span className="truncate text-foreground">{v.label}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">{v.sku || '—'}</span>
          <PriceCell product={product} variant={v} />
          <StockStepper product={product} variant={v} />
        </div>
      ))}
      <div className="flex items-center gap-3 px-2 pt-1">
        {!product.synced && <AddVariant product={product} />}
        <button type="button" onClick={onEdit} className="h-7 text-muted-foreground hover:text-foreground">
          {product.synced ? 'Photos' : 'Details and photos'}
        </button>
      </div>
    </div>
  )
}

/** A size's price, changed in place: type and press Enter (or leave the box). Read-only for sheet products. */
function PriceCell({ product, variant }: { product: ProductItem; variant: Variant }) {
  const queryClient = useQueryClient()
  const canUpdate = useAbility().can('update', 'Product') && !product.synced
  const [draft, setDraft] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (price: number) => updateVariant(product.id, variant.id, { price }),
    onSuccess: (saved) => {
      savedToast(queryClient, `${variant.label} price saved`, saved.changeId)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => setDraft(null),
  })
  if (!canUpdate) {
    return (
      <span className="text-end whitespace-nowrap tabular-nums">{formatMoney(variant.price, product.currency)}</span>
    )
  }
  const commit = () => {
    const n = Number(draft)
    if (draft !== null && Number.isFinite(n) && n >= 0 && n !== variant.price) save.mutate(n)
    else setDraft(null)
  }
  return (
    <span className="flex items-center justify-end gap-1">
      <span className="text-xs text-muted-foreground">{product.currency}</span>
      <input
        aria-label={`Price for ${variant.label}`}
        inputMode="decimal"
        value={draft ?? String(variant.price)}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setDraft(null)
        }}
        className="h-7 w-20 rounded-md border border-transparent bg-transparent px-1.5 text-end tabular-nums outline-none hover:border-input focus:border-ring focus:bg-background"
      />
    </span>
  )
}

/** The empty catalogue: what to add, and why. */
function BrandNew({ canCreate, onAdd }: { canCreate: boolean; onAdd: () => void }) {
  return (
    <div className="mx-4 my-1 flex flex-col items-center gap-5.5 rounded-[14px] border border-dashed border-input px-5 pt-14 pb-10 text-center md:mx-6 md:mb-7 md:pt-18 md:pb-14">
      <span className="flex size-12 items-center justify-center rounded-xl bg-muted text-foreground">
        <Package className="size-6" />
      </span>
      <div className="flex max-w-110 flex-col gap-1.5">
        <span className="text-base font-semibold text-foreground">Add your first product</span>
        <span className="text-pretty text-muted-foreground">
          Add what you sell, with a price and stock for each size or colour. The AI answers customers from this list and
          never quotes anything that isn’t here.
        </span>
      </div>
      {canCreate && (
        <Button onClick={onAdd}>
          <Plus data-icon="inline-start" />
          Add product
        </Button>
      )}
    </div>
  )
}

/** Open the sheet the products come from, or sync it now. */
type PageLink = { label: string; icon: LucideIcon } & (
  | { to: '/products/trends' | '/products/suppliers'; onSelect?: never }
  | { onSelect: () => void; to?: never }
)

/** The page's lesser actions: in a row when the page is wide, under one menu when it isn't. */
function PageLinks({ links }: { links: PageLink[] }) {
  return (
    <>
      <span className="flex items-center gap-2 @max-[1100px]/products:hidden">
        {links.map(({ label, icon: Icon, to, onSelect }) =>
          to ? (
            <Button key={label} variant="ghost" size="sm" asChild>
              <Link to={to}>
                <Icon data-icon="inline-start" />
                {label}
              </Link>
            </Button>
          ) : (
            <Button key={label} variant="ghost" size="sm" onClick={onSelect}>
              <Icon data-icon="inline-start" />
              {label}
            </Button>
          ),
        )}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="More actions"
            className="max-md:size-10 @min-[1100px]/products:hidden"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {links.map(({ label, icon: Icon, to, onSelect }) =>
            to ? (
              <DropdownMenuItem key={label} asChild>
                <Link to={to}>
                  <Icon />
                  {label}
                </Link>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem key={label} onClick={onSelect}>
                <Icon />
                {label}
              </DropdownMenuItem>
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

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
    if (!sheet.syncing) void queryClient.invalidateQueries({ queryKey: ['products'] })
  }
  return (
    <span className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground max-lg:hidden">
        From your {sourceWord(sheet)} · {syncStatus(sheet)}
      </span>
      {canSync && (
        <Button
          variant="outline"
          disabled={sheet.syncing || sync.isPending}
          onClick={() => sync.mutate()}
          title="Sync now"
          className="max-md:size-10 max-md:px-0"
        >
          <RefreshCw data-icon="inline-start" className={cn(sheet.syncing && 'animate-spin')} />
          <span className="max-md:sr-only">Sync now</span>
        </Button>
      )}
      {sheet.editUrl && (
        <Button asChild className="max-md:h-10">
          <a href={sheet.editUrl} target="_blank" rel="noreferrer">
            Open {sourceWord(sheet)}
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
      savedToast(
        queryClient,
        p.active ? `The AI can offer ${p.name} again` : `${p.name} is hidden from the AI`,
        p.changeId,
      )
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
    onSuccess: (saved) => {
      savedToast(queryClient, `${variant.label} stock saved`, saved.changeId)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => setDraft(null),
  })
  const value = draft ?? String(save.isPending ? (save.variables ?? variant.stock) : variant.stock)

  function commit(next = Number(draft)) {
    if (Number.isInteger(next) && next >= 0 && next !== variant.stock) save.mutate(next)
    else setDraft(null)
  }

  // A service is booked, not stocked.
  if (product.durationMinutes)
    return <span className="text-xs text-muted-foreground">{product.durationMinutes} min</span>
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
