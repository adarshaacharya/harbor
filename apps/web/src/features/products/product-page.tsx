import { formatMoney, type ProductItem } from '@harbor/shared'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { MoreHorizontal, Trash2 } from 'lucide-react'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAbility } from '@/hooks/use-ability'
import { deleteProduct, productsQuery, stockHistoryQuery, updateProduct } from '@/lib/api'
import { prefetch } from '@/lib/prefetch'
import { ChangeHistory, savedToast } from '../changes/undo'
import { ProductForm } from './product-form'
import { ProductReviews } from './reviews'

/**
 * A product on its own page: everything about it is edited in one form with one Save (see ProductForm). Showing it
 * to the AI and deleting it are actions in the header, done at once.
 */
/** What a product's page shows first, for its route loader. */
export const preloadProduct = (queryClient: QueryClient, productId: string) =>
  prefetch(queryClient, productsQuery, stockHistoryQuery(productId))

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
      <div className="flex w-full max-w-5xl flex-col gap-6 px-4 pt-4 md:px-6 md:pt-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
              <h1 className="text-xl font-semibold tracking-[-0.015em] text-foreground">
                {productId ? (product?.name ?? 'Product') : 'Add product'}
              </h1>
              {product && <p className="text-muted-foreground">{summary(product)}</p>}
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
          <ProductForm key={product?.id ?? 'new'} product={product} onDone={back} onCancel={back}>
            {product && <ProductReviews productId={product.id} />}
            {product && <StockHistory productId={product.id} />}
            {product && <ChangeHistory productId={product.id} />}
          </ProductForm>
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
