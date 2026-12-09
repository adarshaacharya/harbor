import { MAX_ORDER_TAGS, type OrderView } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { orderTagsQuery, setOrderTags } from '@/lib/api'

/** A tag as the order lists and the panel show it. */
export function OrderTag({ tag, onRemove }: { tag: string; onRemove?: () => void }) {
  return (
    <span className="flex h-5.5 max-w-40 items-center gap-1 rounded-md border bg-muted/50 px-1.5 text-xs text-foreground">
      <span className="truncate">{tag}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove tag ${tag}`}
          onClick={onRemove}
          className="-me-0.5 rounded text-muted-foreground hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  )
}

/**
 * The team's own tags on an order ("gift wrap", "fragile"): any words, with the shop's tags used before offered
 * first. The AI adds them too when the shop's rules say.
 */
export function OrderTags({ order, canEdit }: { order: OrderView; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const { data: inUse = [] } = useQuery({ ...orderTagsQuery, enabled: open })
  const save = useMutation({
    mutationFn: (tags: string[]) => setOrderTags(order.id, tags),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['orders'] }),
    onError: (err) => toast.error(err.message),
  })
  const tags = save.isPending && save.variables ? save.variables : order.tags
  const has = (t: string) => tags.some((x) => x.toLowerCase() === t.toLowerCase())
  const add = (tag: string) => {
    const clean = tag.trim().replace(/\s+/g, ' ').slice(0, 30)
    if (clean && !has(clean)) save.mutate([...tags, clean])
    setTyped('')
    setOpen(false)
  }
  const suggestions = inUse.filter((t) => !has(t.tag))
  const fresh =
    typed.trim() && !has(typed.trim()) && !inUse.some((t) => t.tag.toLowerCase() === typed.trim().toLowerCase())
  if (!canEdit && !tags.length) return null

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((t) => (
        <OrderTag key={t} tag={t} onRemove={canEdit ? () => save.mutate(tags.filter((x) => x !== t)) : undefined} />
      ))}
      {canEdit && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              disabled={tags.length >= MAX_ORDER_TAGS}
            >
              <Plus data-icon="inline-start" />
              Tag
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-0">
            <Command>
              <CommandInput placeholder="Gift wrap, fragile…" value={typed} onValueChange={setTyped} maxLength={30} />
              <CommandList>
                <CommandEmpty>Type a tag.</CommandEmpty>
                {fresh && (
                  <CommandGroup>
                    <CommandItem value={`add ${typed}`} onSelect={() => add(typed)}>
                      Add “{typed.trim()}”
                    </CommandItem>
                  </CommandGroup>
                )}
                {suggestions.length > 0 && (
                  <CommandGroup heading="Used before">
                    {suggestions.map((t) => (
                      <CommandItem key={t.tag} value={t.tag} onSelect={() => add(t.tag)}>
                        <span className="min-w-0 flex-1 truncate">{t.tag}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{t.orders}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
