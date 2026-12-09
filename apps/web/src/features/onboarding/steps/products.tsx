import { formatMoney, type ProductItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileSpreadsheet, Plus, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import shopifyLogo from '@/assets/brands/shopify.svg'
import wooLogo from '@/assets/brands/woocommerce.svg'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { PhotoDrafts } from '@/features/products/photo-drafts'
import { ProductForm } from '@/features/products/product-form'
import { ProductThumb } from '@/features/products/product-thumb'
import { ShopifyStoreForm } from '@/features/settings/connectors/shopify-page'
import { WooStoreForm } from '@/features/settings/connectors/woocommerce-page'
import { catalogSourceQuery, importProducts, onboardingQuery, productsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ProductsPreview } from '../preview'
import { downloadTemplate, readProducts, type SheetResult } from '../spreadsheet'
import { StepLayout, type StepProps } from '../step-layout'

const STORE_NAME = { woocommerce: 'WooCommerce', shopify: 'Shopify' } as const

const priceOf = (p: ProductItem) => {
  const prices = p.variants.map((v) => v.price)
  return formatMoney(Math.min(...prices), p.currency)
}

const LINK =
  'inline-flex items-center gap-1.5 self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline'

/** One answer to "Do you have a website store?". */
function Choice({ title, desc, onClick }: { title: string; desc: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col gap-1 rounded-xl border px-4 py-3.5 text-start transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="font-medium">{title}</span>
      <span className="text-sm text-muted-foreground">{desc}</span>
    </button>
  )
}

export function ProductsStep({ currency, onNext, onBack }: StepProps & { currency: string }) {
  const queryClient = useQueryClient()
  const closeAdd = () => {
    setAdding(false)
    void queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
  }
  // While a connected store syncs, its products appear here as they arrive.
  const { data: catalog } = useQuery({
    ...catalogSourceQuery,
    refetchInterval: (q) => (q.state.data?.source?.syncing ? 2000 : false),
  })
  const store = catalog?.source?.kind === 'woocommerce' || catalog?.source?.kind === 'shopify' ? catalog.source : null
  const syncing = Boolean(store?.syncing)
  const { data: products = [], isPending } = useQuery({ ...productsQuery, refetchInterval: syncing ? 2000 : false })
  const [wasSyncing, setWasSyncing] = useState(syncing)
  if (wasSyncing !== syncing) {
    setWasSyncing(syncing)
    if (!syncing) void queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
  }
  const [adding, setAdding] = useState(false)
  const [showAll, setShowAll] = useState(false)
  // Asked first: a website store is the master copy of products; without one, products are added here.
  const [picked, setWebsite] = useState<boolean | null>(null)
  const website = picked ?? (store ? true : products.length ? false : null)
  const [connecting, setConnecting] = useState<'woocommerce' | 'shopify' | null>(null)
  const [sheet, setSheet] = useState<(SheetResult & { file: string }) | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const upload = useMutation({
    mutationFn: importProducts,
    onSuccess: async (result) => {
      setSheet(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: productsQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey }),
      ])
      toast.success(
        `Added ${result.products} ${result.products === 1 ? 'product' : 'products'}` +
          (result.photosSkipped ? `. ${result.photosSkipped} photo links didn’t work.` : ''),
      )
    },
  })

  async function pick(file: File | undefined) {
    if (!file) return
    upload.reset()
    if (!/\.(csv|txt)$/i.test(file.name) && file.type !== 'text/csv') {
      setSheet({
        file: file.name,
        products: [],
        found: [],
        skipped: [],
        error: 'Save it as CSV first: File → Download → CSV.',
      })
      return
    }
    setSheet({ file: file.name, ...readProducts(await file.text()) })
  }

  return (
    <StepLayout
      title="Add your products"
      desc="The AI only sells what’s here, at these prices."
      onBack={onBack}
      next={{
        onClick: onNext,
        disabled: products.length === 0,
        hint: products.length === 0 ? 'Add at least one product' : undefined,
      }}
      preview={<ProductsPreview products={products} currency={currency} />}
    >
      {website === null ? (
        <div className="flex flex-col gap-3">
          <p className="font-medium">Do you have a website store?</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice
              title="No, I sell on social media"
              desc="Instagram, Facebook, TikTok or WhatsApp. Add products from photos."
              onClick={() => setWebsite(false)}
            />
            <Choice
              title="Yes, Shopify or WooCommerce"
              desc="Bring in its products; stock stays in sync."
              onClick={() => setWebsite(true)}
            />
          </div>
        </div>
      ) : website ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 rounded-xl border px-4 py-3.5 sm:flex-row sm:items-center">
            <span className="flex flex-1 flex-col">
              <span className="font-medium">
                {store ? `${store.kind === 'shopify' ? 'Shopify' : 'WooCommerce'} connected` : 'Connect your store'}
              </span>
              <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                {syncing && <Spinner className="size-3.5" />}
                {store
                  ? syncing
                    ? 'Bringing in your products…'
                    : `${store.products} ${store.products === 1 ? 'product' : 'products'} · stock stays in sync`
                  : 'Bring in its products; stock stays in sync.'}
              </span>
            </span>
            {!store && (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setConnecting('woocommerce')}>
                  <img src={wooLogo} alt="" className="h-3.5" />
                  WooCommerce
                </Button>
                <Button variant="outline" size="sm" onClick={() => setConnecting('shopify')}>
                  <img src={shopifyLogo} alt="" className="h-3.5" />
                  Shopify
                </Button>
              </div>
            )}
          </div>
          {!store && (
            <button type="button" onClick={() => setWebsite(false)} className={LINK}>
              No website? Add products here
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <PhotoDrafts
            compact={products.length > 0}
            currency={currency}
            onSaved={(count) => {
              toast.success(`Added ${count} ${count === 1 ? 'product' : 'products'}`)
              void queryClient.invalidateQueries({ queryKey: onboardingQuery.queryKey })
            }}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" onClick={() => setAdding(true)} className={LINK}>
              <Plus className="size-3.5" />
              Add one by hand
            </button>
            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
              <button type="button" onClick={() => input.current?.click()} className={LINK}>
                <FileSpreadsheet className="size-3.5" />
                Upload a spreadsheet
              </button>
              <button type="button" onClick={downloadTemplate} className={cn(LINK, 'text-faint-foreground')}>
                (sample)
              </button>
            </span>
            <button type="button" onClick={() => setWebsite(true)} className={LINK}>
              I have a website store
            </button>
          </div>
          <p className="text-sm text-muted-foreground">
            Selling on Instagram or WhatsApp too? Connect them next; same products everywhere.
          </p>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {sheet && (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-medium">{sheet.file}</span>
            <Button variant="ghost" size="icon-sm" aria-label="Remove file" onClick={() => setSheet(null)}>
              <X />
            </Button>
          </div>
          {sheet.error && (
            <Alert variant={sheet.products.length ? 'default' : 'destructive'}>
              <AlertDescription>{sheet.error}</AlertDescription>
            </Alert>
          )}
          {sheet.products.length > 0 && (
            <>
              <ul className="flex flex-col divide-y rounded-lg border text-sm">
                {sheet.products.slice(0, 5).map((p) => (
                  <li key={p.name} className="flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="text-muted-foreground">
                      {p.variants.length > 1 ? `${p.variants.length} options · ` : ''}
                      {formatMoney(p.variants[0]?.price ?? 0, currency)}
                    </span>
                  </li>
                ))}
                {sheet.products.length > 5 && (
                  <li className="px-3 py-2 text-muted-foreground">and {sheet.products.length - 5} more</li>
                )}
              </ul>
              {sheet.skipped.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  {sheet.skipped.length} {sheet.skipped.length === 1 ? 'row' : 'rows'} left out (no name or price): row{' '}
                  {sheet.skipped
                    .slice(0, 5)
                    .map((s) => s.row)
                    .join(', ')}
                  {sheet.skipped.length > 5 ? '…' : ''}
                </p>
              )}
              {upload.error && (
                <Alert variant="destructive">
                  <AlertDescription>{upload.error.message}</AlertDescription>
                </Alert>
              )}
              <Button
                className="self-start"
                disabled={upload.isPending}
                onClick={() => upload.mutate({ products: sheet.products })}
              >
                <Upload data-icon="inline-start" />
                {upload.isPending
                  ? 'Adding…'
                  : `Add ${sheet.products.length} ${sheet.products.length === 1 ? 'product' : 'products'}`}
              </Button>
            </>
          )}
        </div>
      )}

      {isPending ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : (
        products.length > 0 && (
          <section className="overflow-hidden rounded-xl border">
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              aria-expanded={showAll}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-start transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none"
            >
              <span className="flex -space-x-2">
                {products.slice(0, 4).map((p) => (
                  <ProductThumb
                    key={p.id}
                    name={p.name}
                    src={p.images[0]}
                    className="size-8 rounded-md ring-2 ring-background"
                  />
                ))}
              </span>
              <span className="min-w-0 flex-1 font-medium">
                {products.length} {products.length === 1 ? 'product' : 'products'} added
              </span>
              <span className="text-sm text-muted-foreground">{showAll ? 'Hide' : 'See all'}</span>
            </button>
            {showAll && (
              <ul className="flex max-h-80 flex-col divide-y overflow-y-auto border-t">
                {products.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                    <ProductThumb name={p.name} src={p.images[0]} className="size-8 rounded-md" />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="text-sm text-muted-foreground tabular-nums">{priceOf(p)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      )}

      <Dialog open={connecting !== null} onOpenChange={(open) => !open && setConnecting(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogTitle className="flex items-center gap-2">
            <img src={connecting === 'shopify' ? shopifyLogo : wooLogo} alt="" className="h-4.5" />
            Connect {connecting && STORE_NAME[connecting]}
          </DialogTitle>
          {connecting === 'woocommerce' && <WooStoreForm onConnected={() => setConnecting(null)} />}
          {connecting === 'shopify' && <ShopifyStoreForm onConnected={() => setConnecting(null)} />}
        </DialogContent>
      </Dialog>

      {/* Setup keeps its place, so adding one product stays in a dialog here. */}
      <Dialog open={adding} onOpenChange={(open) => !open && closeAdd()}>
        <DialogContent className="max-h-[90svh] overflow-y-auto px-4 pt-5 pb-0 sm:max-w-3xl md:px-7">
          <DialogTitle>Add product</DialogTitle>
          {adding && <ProductForm onDone={closeAdd} onCancel={closeAdd} />}
        </DialogContent>
      </Dialog>
    </StepLayout>
  )
}
