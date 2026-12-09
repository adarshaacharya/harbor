import type { AgentSummary } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { agentsQuery, contactsQuery, updateAgent } from '@/lib/api'

/** At most this many customers try a draft, like the server allows. */
const MAX_TESTERS = 10

/**
 * The customers a draft customer agent already answers, so the owner tries it on real chats before it goes live.
 * Everyone else keeps the sales agent until then.
 */
export function Testers({ agent, canEdit }: { agent: AgentSummary; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (ids: string[]) => updateAgent(agent.id, { testers: ids }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey }),
    onError: (err) => toast.error(err.message),
  })
  const ids = agent.testers.map((t) => t.id)
  return (
    <section aria-label="Try it with" className="flex flex-col gap-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Try it with</h3>
        {canEdit && ids.length < MAX_TESTERS && (
          <AddTester taken={ids} onPick={(id) => save.mutate([...ids, id])} disabled={save.isPending} />
        )}
      </div>
      {agent.testers.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {agent.testers.map((t) => (
            <li key={t.id} className="flex items-center gap-1 rounded-md bg-muted py-0.5 ps-2 pe-1 text-xs">
              {t.name ?? 'No name'}
              {canEdit && (
                <button
                  type="button"
                  aria-label={`Stop trying with ${t.name ?? 'this customer'}`}
                  className="rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  onClick={() => save.mutate(ids.filter((id) => id !== t.id))}
                >
                  <X className="size-3" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">It answers these customers while it’s a draft.</p>
      )}
    </section>
  )
}

/** Search and pick one customer (not one already taken). */
export function AddTester({
  taken,
  onPick,
  disabled,
}: {
  taken: string[]
  onPick: (id: string, name: string) => void
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const { data, isFetching } = useQuery({
    ...contactsQuery({ table: { search: search || undefined, perPage: 8 } }),
    enabled: open,
  })
  const options = (data?.items ?? []).filter((c) => !taken.includes(c.id))
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" disabled={disabled}>
          <Plus data-icon="inline-start" />
          Add
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search customers" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{isFetching ? 'Looking…' : 'No customer found'}</CommandEmpty>
            {options.map((c) => (
              <CommandItem
                key={c.id}
                value={c.id}
                onSelect={() => {
                  onPick(c.id, c.name ?? c.phone ?? c.email ?? 'No name')
                  setOpen(false)
                  setSearch('')
                }}
              >
                <span className="truncate">{c.name ?? c.phone ?? c.email ?? 'No name'}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
