import { MAX_PAIRS, type ProductItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAbility } from '@/hooks/use-ability'
import { boughtTogetherQuery, productsQuery, updateProduct } from '@/lib/api'
import { ProductThumb } from './product-thumb'

/**
 * What the owner says goes well with a product (a belt with jeans, gift wrap with anything): the AI suggests these
 * when a customer is choosing it. Without picks, the AI suggests what customers often bought with it, listed first
 * in the picker.
 */
export function ProductPairs({ product }: { product: ProductItem }) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Product')
  const [open, setOpen] = useState(false)
  const { data: catalogue = [] } = useQuery(productsQuery)
  const { data: together = [] } = useQuery({ ...boughtTogetherQuery(product.id), enabled: open })
  const save = useMutation({
    mutationFn: (pairsWith: string[]) => updateProduct(product.id, { pairsWith }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['products'] }),
    onError: (err) => toast.error(err.message),
  })
  const picks = save.isPending && save.variables ? save.variables : product.pairsWith
  const byId = new Map(catalogue.map((p) => [p.id, p]))
  const chosen = picks.flatMap((id) => byId.get(id) ?? [])
  const others = catalogue.filter((p) => p.id !== product.id && p.active && !picks.includes(p.id))
  const often = together.flatMap((t) => {
    const p = others.find((o) => o.id === t.productId)
    return p ? [{ ...p, orders: t.orders }] : []
  })
  const rest = others.filter((p) => !often.some((o) => o.id === p.id))
  const add = (id: string) => {
    save.mutate([...picks, id])
    setOpen(false)
  }
  if (!canEdit && !chosen.length) return null

  return (
    <section className="flex flex-wrap items-center gap-2">
      <span className="me-1 font-medium text-foreground">Goes well with</span>
      {chosen.map((p) => (
        <span key={p.id} className="flex h-7 items-center gap-1.5 rounded-md border bg-background ps-1 pe-1 text-sm">
          <ProductThumb name={p.name} src={p.images[0]} className="size-5 rounded" />
          <Link to="/products/$productId" params={{ productId: p.id }} className="max-w-40 truncate hover:underline">
            {p.name}
          </Link>
          {canEdit && (
            <button
              type="button"
              aria-label={`Remove ${p.name}`}
              onClick={() => save.mutate(picks.filter((id) => id !== p.id))}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {canEdit && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={picks.length >= MAX_PAIRS}>
              <Plus data-icon="inline-start" />
              Add
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-0">
            <Command>
              <CommandInput placeholder="Find a product" />
              <CommandList>
                <CommandEmpty>No product found.</CommandEmpty>
                {often.length > 0 && (
                  <CommandGroup heading="Often bought with it">
                    {often.map((p) => (
                      <CommandItem key={p.id} value={p.name} onSelect={() => add(p.id)} className="gap-2.5">
                        <ProductThumb name={p.name} src={p.images[0]} className="size-7 rounded" />
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        <span className="text-xs text-muted-foreground">{p.orders} orders</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
                <CommandGroup heading={often.length ? 'All products' : undefined}>
                  {rest.map((p) => (
                    <CommandItem key={p.id} value={p.name} onSelect={() => add(p.id)} className="gap-2.5">
                      <ProductThumb name={p.name} src={p.images[0]} className="size-7 rounded" />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
      {canEdit && !chosen.length && (
        <span className="text-xs text-muted-foreground">The AI suggests these when customers choose it.</span>
      )}
    </section>
  )
}
