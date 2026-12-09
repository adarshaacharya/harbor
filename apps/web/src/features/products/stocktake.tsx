import type { ProductItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { SearchInput } from '@/components/data/search-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { savedToast } from '@/features/changes/undo'
import { productsQuery, saveStocktake } from '@/lib/api'
import { cn } from '@/lib/utils'

type Line = { variantId: string; name: string; stock: number }

/** Every option the shop counts by hand: not services, and not ones synced from a store or sheet. */
const linesOf = (products: ProductItem[]): Line[] =>
  products
    .filter((p) => !p.synced && !p.durationMinutes)
    .flatMap((p) =>
      p.variants.map((v) => ({
        variantId: v.id,
        name: v.label === 'Default' ? p.name : `${p.name} (${v.label})`,
        stock: v.stock,
      })),
    )
    .sort((a, b) => a.name.localeCompare(b.name))

/**
 * A stocktake (Prediko's): the owner counts what is on the shelf and types it beside what the app thinks; only the
 * differences are saved, as one change they can undo.
 */
export function Stocktake({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">{open && <CountSheet onClose={onClose} />}</SheetContent>
    </Sheet>
  )
}

function CountSheet({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const { data: products = [] } = useQuery(productsQuery)
  const lines = linesOf(products)
  const [search, setSearch] = useState('')
  const [counted, setCounted] = useState<Record<string, string>>({})
  const changes = lines.flatMap((l) => {
    const typed = counted[l.variantId]
    return typed !== undefined && /^\d+$/.test(typed) && Number(typed) !== l.stock
      ? [{ variantId: l.variantId, stock: Number(typed) }]
      : []
  })
  const shown = search.trim() ? lines.filter((l) => l.name.toLowerCase().includes(search.trim().toLowerCase())) : lines
  const save = useMutation({
    mutationFn: () => saveStocktake({ counts: changes }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      savedToast(queryClient, `Stock counted: ${r.changed} ${r.changed === 1 ? 'change' : 'changes'}`, r.changeId)
      onClose()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="text-[15px]">Count stock</SheetTitle>
        <SearchInput value={search} onChange={setSearch} placeholder="Find a product" label="Find a product" />
      </SheetHeader>
      <ul className="flex-1 divide-y overflow-y-auto text-[13px]">
        {shown.map((l) => {
          const typed = counted[l.variantId] ?? ''
          const diff = /^\d+$/.test(typed) ? Number(typed) - l.stock : 0
          return (
            <li key={l.variantId} className="flex items-center gap-3 px-4 py-2">
              <label htmlFor={`count-${l.variantId}`} className="min-w-0 flex-1 truncate">
                {l.name}
              </label>
              <span className="w-12 text-end text-xs text-muted-foreground tabular-nums">{l.stock}</span>
              <Input
                id={`count-${l.variantId}`}
                inputMode="numeric"
                placeholder={String(l.stock)}
                value={typed}
                onChange={(e) => setCounted((c) => ({ ...c, [l.variantId]: e.target.value.trim() }))}
                className="h-8 w-20 text-end tabular-nums"
              />
              <span
                className={cn(
                  'w-10 text-end text-xs tabular-nums',
                  diff < 0 ? 'text-destructive' : diff > 0 ? 'text-success' : 'text-transparent',
                )}
              >
                {diff > 0 ? `+${diff}` : diff}
              </span>
            </li>
          )
        })}
        {!shown.length && (
          <li className="px-4 py-6 text-center text-muted-foreground">
            {lines.length ? 'No product matches.' : 'Stock comes from your store or sheet: count it there.'}
          </li>
        )}
      </ul>
      <SheetFooter className="flex-row items-center justify-end gap-2 border-t">
        <Button size="sm" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" disabled={!changes.length || save.isPending} onClick={() => save.mutate()}>
          {changes.length ? `Save ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : 'Save count'}
        </Button>
      </SheetFooter>
    </>
  )
}
