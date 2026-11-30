import { MAX_COMPARE_PRODUCTS } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { productsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/** The products a compare card lines up, when it's opened by hand (trying it, or a teammate sending it): 2 or 3. */
export function PickProducts({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const { data: catalogue = [] } = useQuery(productsQuery)
  const names = value.map((id) => catalogue.find((p) => p.id === id)?.name).filter(Boolean)
  const full = value.length >= MAX_COMPARE_PRODUCTS
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="min-w-0 flex-1 justify-between font-normal">
          <span className={cn('truncate', !names.length && 'text-muted-foreground')}>
            {names.length ? names.join(', ') : `Pick 2 or ${MAX_COMPARE_PRODUCTS} products`}
          </span>
          <ChevronDown data-icon="inline-end" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command>
          <CommandInput placeholder="Find a product" />
          <CommandList>
            <CommandEmpty>No product found.</CommandEmpty>
            {catalogue
              .filter((p) => p.active)
              .map((p) => {
                const on = value.includes(p.id)
                return (
                  <CommandItem
                    key={p.id}
                    value={p.name}
                    disabled={!on && full}
                    onSelect={() => onChange(on ? value.filter((id) => id !== p.id) : [...value, p.id])}
                    className="gap-2.5"
                  >
                    {p.images[0] ? (
                      <img src={p.images[0]} alt="" className="size-7 rounded object-cover" />
                    ) : (
                      <span className="size-7 rounded bg-muted" />
                    )}
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {on && <Check className="size-3.5 text-foreground" />}
                  </CommandItem>
                )
              })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
