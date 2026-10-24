import type { ProductItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Package, Plus, Trash2, X } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'
import { ConfigDrawer } from '@/components/config-drawer'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { createProduct, deleteProduct, productsQuery, updateVariant } from '@/lib/api'

function formatPrice(price: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(price)
  } catch {
    return `${currency} ${price}`
  }
}

export function Products() {
  const { data: products = [], isPending, error } = useQuery(productsQuery)
  const [adding, setAdding] = useState(false)

  return (
    <>
      <Header>
        <Search className="me-auto" />
        <ThemeSwitch />
        <ConfigDrawer />
        <ProfileDropdown />
      </Header>

      <Main>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold">Products</h1>
            <p className="text-muted-foreground">The AI answers prices and stock only from this list.</p>
          </div>
          <Button onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            Add product
          </Button>
        </div>

        {isPending && (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}
        {error && <p className="text-sm text-destructive">Could not load products.</p>}

        {!isPending && !error && products.length === 0 && (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Package />
              </EmptyMedia>
              <EmptyTitle>No products yet</EmptyTitle>
              <EmptyDescription>Add your first product so the AI can quote prices and stock.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setAdding(true)}>Add product</Button>
            </EmptyContent>
          </Empty>
        )}

        <div className="flex flex-col gap-4">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>

        <NewProductDialog open={adding} onOpenChange={setAdding} />
      </Main>
    </>
  )
}

function ProductCard({ product }: { product: ProductItem }) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => deleteProduct(product.id),
    onSuccess: () => {
      toast.success(`Deleted ${product.name}`)
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>{product.name}</CardTitle>
        {product.description && <CardDescription>{product.description}</CardDescription>}
        <CardAction>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Delete ${product.name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            <Trash2 />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Variant</TableHead>
              <TableHead>Price</TableHead>
              <TableHead className="w-48">Stock</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {product.variants.map((v) => (
              <VariantRow key={v.id} productId={product.id} currency={product.currency} variant={v} />
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  })

  function commit() {
    const value = Number(stock)
    if (Number.isInteger(value) && value >= 0 && value !== variant.stock) save.mutate(value)
    else setStock(String(variant.stock))
  }

  return (
    <TableRow>
      <TableCell>{variant.label}</TableCell>
      <TableCell>{formatPrice(variant.price, currency)}</TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Input
            aria-label={`Stock for ${variant.label}`}
            value={stock}
            inputMode="numeric"
            onChange={(e) => setStock(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="h-8 w-20"
          />
          {variant.stock === 0 && <Badge variant="destructive">Out of stock</Badge>}
        </div>
      </TableCell>
    </TableRow>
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
