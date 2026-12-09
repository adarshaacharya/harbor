import { MAX_PRODUCT_DETAILS, type ProductItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Lightbulb, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { productDetailsNextQuery, suggestProductDetails, updateProduct } from '@/lib/api'

type Row = { name: string; value: string; from?: 'text' | 'photo' }

const rowsOf = (details: Record<string, string>): Row[] =>
  Object.entries(details).map(([name, value]) => ({ name, value }))
const detailsOf = (rows: Row[]) =>
  Object.fromEntries(rows.filter((r) => r.name.trim() && r.value.trim()).map((r) => [r.name.trim(), r.value.trim()]))

/** Name → value rows to check and edit, each saying where an AI suggestion came from. */
function DetailRows({
  rows,
  onChange,
  disabled,
}: {
  rows: Row[]
  onChange: (rows: Row[]) => void
  disabled?: boolean
}) {
  const set = (i: number, patch: Partial<Row>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch, from: undefined } : r)))
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map((r, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place
        <div key={i} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto_auto] items-center gap-1.5">
          <Input
            aria-label={`Detail ${i + 1} name`}
            value={r.name}
            maxLength={40}
            disabled={disabled}
            onChange={(e) => set(i, { name: e.target.value })}
            className="h-8"
          />
          <Input
            aria-label={`${r.name || `Detail ${i + 1}`} value`}
            value={r.value}
            maxLength={120}
            disabled={disabled}
            onChange={(e) => set(i, { value: e.target.value })}
            className="h-8"
          />
          <span className="w-[4.25rem] text-[11px] whitespace-nowrap text-faint-foreground">{r.from ? `from ${r.from}` : ''}</span>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove ${r.name || 'detail'}`}
            disabled={disabled}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <X />
          </Button>
        </div>
      ))}
      {!disabled && rows.length < MAX_PRODUCT_DETAILS && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="self-start text-muted-foreground"
          onClick={() => onChange([...rows, { name: '', value: '' }])}
        >
          <Plus data-icon="inline-start" />
          Add a detail
        </Button>
      )}
    </div>
  )
}

/**
 * A product's details (fabric, fit, care): what search and the AI use to answer "is it cotton?". The team writes
 * them, or the AI suggests them from the product's words and photo for the team to check.
 */
export function ProductDetails({ product }: { product: ProductItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const [rows, setRows] = useState<Row[]>(rowsOf(product.details))
  const changed = JSON.stringify(detailsOf(rows)) !== JSON.stringify(product.details)
  const fill = useMutation({
    mutationFn: () => suggestProductDetails(product.id),
    onSuccess: (s) => {
      const have = new Set(rows.map((r) => r.name.toLowerCase()))
      const added = s.details.filter((d) => !have.has(d.name.toLowerCase()))
      if (!added.length) toast('Nothing more in its words or photo')
      setRows([...rows, ...added].slice(0, MAX_PRODUCT_DETAILS))
    },
    onError: (err) => toast.error(err.message),
  })
  const save = useMutation({
    mutationFn: () => updateProduct(product.id, { details: detailsOf(rows) }),
    onSuccess: () => {
      toast.success('Details saved')
      void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err) => toast.error(err.message),
  })
  if (!canEdit && !rows.length) return null
  return (
    <section aria-label="Details" className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <span className="flex-1 font-medium text-foreground">Details</span>
        {canEdit && (
          <Button size="sm" variant="ghost" disabled={fill.isPending} onClick={() => fill.mutate()}>
            {fill.isPending ? <Spinner data-icon="inline-start" /> : <Lightbulb data-icon="inline-start" />}
            Fill in with AI
          </Button>
        )}
      </div>
      <DetailRows rows={rows} onChange={setRows} disabled={!canEdit} />
      {canEdit && (
        <Button size="sm" className="self-start" disabled={!changed || save.isPending} onClick={() => save.mutate()}>
          Save details
        </Button>
      )}
    </section>
  )
}

/**
 * "Fill in details" (Manifest's Foundation step that turns messy product text into fields): product by product, the
 * AI suggests details from the words and photo; the team checks, saves or skips. Products with details are done.
 */
export function FillDetails({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [skip, setSkip] = useState<string[]>([])
  const { data } = useQuery({ ...productDetailsNextQuery(skip), enabled: open })
  const product = data?.product ?? null
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Fill in details</DialogTitle>
          <DialogDescription>
            {data ? `${data.done} of ${data.total} products have details` : 'Loading…'}
          </DialogDescription>
        </DialogHeader>
        {!data ? (
          <Skeleton className="h-40" />
        ) : product ? (
          <Step
            key={product.id}
            product={product}
            onDone={() => void queryClient.invalidateQueries({ queryKey: ['products'] })}
            onSkip={() => setSkip([...skip, product.id])}
          />
        ) : (
          <p className="py-6 text-center text-muted-foreground">Every product for sale has details.</p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Step({ product, onDone, onSkip }: { product: ProductItem; onDone: () => void; onSkip: () => void }) {
  const [rows, setRows] = useState<Row[]>([])
  const { isPending, error } = useQuery({
    queryKey: ['products', 'details-suggest', product.id],
    queryFn: async () => {
      const s = await suggestProductDetails(product.id)
      setRows(s.details)
      return s
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const save = useMutation({
    mutationFn: () => updateProduct(product.id, { details: detailsOf(rows) }),
    onSuccess: onDone,
    onError: (err) => toast.error(err.message),
  })
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex flex-col gap-1.5 rounded-[10px] border p-3">
          <span className="font-mono text-[10.5px] tracking-wide text-faint-foreground uppercase">As written</span>
          <span className="font-medium text-foreground">{product.name}</span>
          <span className="line-clamp-6 text-muted-foreground">{product.description || 'No description'}</span>
        </div>
        <div className="flex flex-col gap-2 rounded-[10px] border p-3">
          <span className="font-mono text-[10.5px] tracking-wide text-faint-foreground uppercase">Details</span>
          {isPending ? (
            <span className="flex items-center gap-2 text-muted-foreground">
              <Spinner /> Reading its words and photo…
            </span>
          ) : (
            <>
              {error && <span className="text-destructive">{error.message}</span>}
              {!rows.length && !error && <span className="text-muted-foreground">Nothing in its words or photo.</span>}
              <DetailRows rows={rows} onChange={setRows} />
            </>
          )}
        </div>
      </div>
      <DialogFooter>
        <Button variant="ghost" size="sm" onClick={onSkip}>
          Skip
        </Button>
        <Button
          size="sm"
          disabled={isPending || !Object.keys(detailsOf(rows)).length || save.isPending}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      </DialogFooter>
    </div>
  )
}
