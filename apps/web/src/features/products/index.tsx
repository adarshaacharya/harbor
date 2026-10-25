import { formatMoney, type ProductItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, Package, Plus, SearchIcon, Trash2, X } from 'lucide-react'
import { type FormEvent, Fragment, useState } from 'react'
import { toast } from 'sonner'
import { Main } from '@/components/layout/main'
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
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { createProduct, deleteProduct, productsQuery, updateVariant } from '@/lib/api'
import { cn } from '@/lib/utils'

const LOW_STOCK = 2

export function Products() {
  const { data: products = [], isPending, error } = useQuery(productsQuery)
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')
  const ability = useAbility()

  const query = search.trim().toLowerCase()
  const filtered = products.filter(
    (p) =>
      !query ||
      p.name.toLowerCase().includes(query) ||
      p.description?.toLowerCase().includes(query) ||
      p.variants.some((v) => v.label.toLowerCase().includes(query) || v.sku?.toLowerCase().includes(query)),
  )
  const variantCount = products.reduce((n, p) => n + p.variants.length, 0)
  const outOfStock = products.reduce((n, p) => n + p.variants.filter((v) => v.stock === 0).length, 0)

  return (
    <>
      <PageHeader
        title="Products"
        meta={
          products.length > 0 && (
            <span className="tabular-nums">
              {products.length} products · {variantCount} variants
              {outOfStock > 0 && <span className="text-destructive"> · {outOfStock} out of stock</span>}
            </span>
          )
        }
        actions={
          ability.can('create', 'Product') && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" />
              Add product
            </Button>
          )
        }
      />
      <div className="flex shrink-0 items-center gap-3 border-b px-3 py-2 md:px-4">
        <div className="relative w-full max-w-xs">
          <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint-foreground" />
          <input
            type="search"
            aria-label="Search products"
            placeholder="Search name, variant or SKU"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-full rounded-md bg-muted ps-8 pe-2 text-[13px] outline-none placeholder:text-faint-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <p className="ms-auto hidden text-xs text-muted-foreground lg:block">
          The AI quotes prices and stock only from this list.
        </p>
      </div>

      <Main className="md:py-4">
        {isPending && <Skeleton className="h-64 w-full" />}
        {error && <p className="text-[13px] text-destructive">Could not load products.</p>}

        {!isPending && !error && products.length === 0 && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Package />
              </EmptyMedia>
              <EmptyTitle>No products yet</EmptyTitle>
              <EmptyDescription>Add your first product so the AI can quote prices and stock.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent hidden={!ability.can('create', 'Product')}>
              <Button size="sm" onClick={() => setAdding(true)}>
                Add product
              </Button>
            </EmptyContent>
          </Empty>
        )}

        {!isPending && products.length > 0 && filtered.length === 0 && (
          <p className="py-10 text-center text-[13px] text-muted-foreground">No products match “{search}”.</p>
        )}

        {filtered.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[36rem] text-[13px]">
              <thead>
                <tr className="border-b bg-muted/50 text-start text-xs text-muted-foreground">
                  <th className="px-3 py-2 text-start font-medium">Product / variant</th>
                  <th className="px-3 py-2 text-start font-medium">SKU</th>
                  <th className="px-3 py-2 text-end font-medium">Price</th>
                  <th className="w-40 px-3 py-2 text-start font-medium">Stock</th>
                  <th className="w-10 px-2 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <ProductRows key={p.id} product={p} />
                ))}
              </tbody>
            </table>
          </div>
        )}

        <NewProductDialog open={adding} onOpenChange={setAdding} />
      </Main>
    </>
  )
}

/** One product as a group: a header row, then one row per variant. */
function ProductRows({ product }: { product: ProductItem }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const canDelete = useAbility().can('delete', 'Product')
  const remove = useMutation({
    mutationFn: () => deleteProduct(product.id),
    onSuccess: () => {
      toast.success(`Deleted ${product.name}`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
  })

  return (
    <Fragment>
      <tr className="border-b bg-muted/25 [&:not(:first-child)]:border-t">
        <td colSpan={4} className="px-3 py-2.5">
          <div className="flex items-baseline gap-2">
            <span className="font-semibold">{product.name}</span>
            <span className="text-xs text-faint-foreground">{product.currency}</span>
          </div>
          {product.description && (
            <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{product.description}</p>
          )}
        </td>
        <td className="px-2 py-2 text-end">
          {canDelete && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${product.name}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                    <Trash2 />
                    Delete product
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <AlertDialog open={confirming} onOpenChange={setConfirming}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete {product.name}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The AI stops offering it right away. Past orders keep their item names and prices.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction
                      className={buttonVariants({ variant: 'destructive' })}
                      onClick={() => remove.mutate()}
                    >
                      Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
        </td>
      </tr>
      {product.variants.map((v) => (
        <VariantRow key={v.id} productId={product.id} currency={product.currency} variant={v} />
      ))}
    </Fragment>
  )
}

function VariantRow({
  productId,
  currency,
  variant,
}: {
  productId: string
  currency: string
  variant: ProductItem['variants'][number]
}) {
  const queryClient = useQueryClient()
  const [stock, setStock] = useState(String(variant.stock))
  const save = useMutation({
    mutationFn: (value: number) => updateVariant(productId, variant.id, { stock: value }),
    onSuccess: () => {
      toast.success(`Stock for ${variant.label} set to ${stock}`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: () => setStock(String(variant.stock)),
  })

  function commit() {
    const value = Number(stock)
    if (Number.isInteger(value) && value >= 0 && value !== variant.stock) save.mutate(value)
    else setStock(String(variant.stock))
  }

  return (
    <tr className="border-b last:border-b-0 hover:bg-accent/40">
      <td className="py-2 ps-7 pe-3">{variant.label}</td>
      <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{variant.sku || '—'}</td>
      <td className="px-3 py-2 text-end tabular-nums">{formatMoney(variant.price, currency)}</td>
      <td className="px-3 py-1.5">
        <div className="flex items-center gap-2">
          <input
            aria-label={`Stock for ${variant.label}`}
            value={stock}
            inputMode="numeric"
            onChange={(e) => setStock(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className={cn(
              'h-7 w-16 rounded-md border border-transparent bg-transparent px-2 tabular-nums outline-none transition-colors',
              'hover:border-input focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30',
            )}
          />
          {save.isPending && <Spinner className="size-3.5" />}
          {variant.stock === 0 ? (
            <Badge variant="danger">Out of stock</Badge>
          ) : variant.stock <= LOW_STOCK ? (
            <Badge variant="warning">Low</Badge>
          ) : null}
        </div>
      </td>
      <td />
    </tr>
  )
}

type VariantDraft = { label: string; price: string; stock: string }
const emptyDraft = (): VariantDraft[] => [{ label: 'Default', price: '', stock: '0' }]

function NewProductDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [variants, setVariants] = useState<VariantDraft[]>(emptyDraft)

  function reset() {
    setName('')
    setDescription('')
    setVariants(emptyDraft())
  }

  const create = useMutation({
    mutationFn: createProduct,
    onSuccess: (product) => {
      toast.success(`Added ${product.name}`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      reset()
      onOpenChange(false)
    },
  })

  function setVariant(i: number, patch: Partial<VariantDraft>) {
    setVariants((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)))
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    create.mutate({
      name,
      description: description || undefined,
      currency: currency.toUpperCase(),
      variants: variants.map((v) => ({
        label: v.label || 'Default',
        price: Number(v.price),
        stock: Number(v.stock) || 0,
      })),
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={onSubmit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>Add product</DialogTitle>
            <DialogDescription>Each variant has its own price and stock, e.g. "Red / XL".</DialogDescription>
          </DialogHeader>

          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              <Field>
                <FieldLabel htmlFor="product-name">Name</FieldLabel>
                <Input id="product-name" required value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="product-currency">Currency</FieldLabel>
                <Input
                  id="product-currency"
                  required
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="product-description">Description</FieldLabel>
              <Textarea
                id="product-description"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <FieldDescription>Optional. The AI uses it to match customer questions.</FieldDescription>
            </Field>

            <FieldSet>
              <FieldLegend variant="label">Variants</FieldLegend>
              <div className="flex flex-col gap-2">
                {variants.map((v, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows are only appended or removed by position
                  <div key={i} className="flex gap-2">
                    <Input
                      aria-label="Variant label"
                      placeholder="Label"
                      value={v.label}
                      onChange={(e) => setVariant(i, { label: e.target.value })}
                    />
                    <Input
                      aria-label="Price"
                      placeholder="Price"
                      required
                      inputMode="decimal"
                      value={v.price}
                      onChange={(e) => setVariant(i, { price: e.target.value })}
                      className="w-28"
                    />
                    <Input
                      aria-label="Stock"
                      placeholder="Stock"
                      inputMode="numeric"
                      value={v.stock}
                      onChange={(e) => setVariant(i, { stock: e.target.value })}
                      className="w-20"
                    />
                    {variants.length > 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label="Remove variant"
                        onClick={() => setVariants((vs) => vs.filter((_, j) => j !== i))}
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => setVariants((vs) => [...vs, { label: '', price: vs.at(-1)?.price ?? '', stock: '0' }])}
              >
                <Plus data-icon="inline-start" />
                Add variant
              </Button>
            </FieldSet>
          </FieldGroup>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Spinner data-icon="inline-start" />}
              Save product
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
