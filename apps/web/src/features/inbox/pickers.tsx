import type { LabelItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, UserRound, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAgents } from '@/features/agents/use-agents'
import { useAbility } from '@/hooks/use-ability'
import { createLabel, labelsQuery, usersQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContactAvatar } from './channel'

const FALLBACK_COLOR = '#8B8B8B'

export function useLabelColors() {
  const { data: labels = [] } = useQuery(labelsQuery)
  return (name: string) => labels.find((l) => l.name === name)?.color ?? FALLBACK_COLOR
}

/** A label as a small chip: coloured dot and name, optionally removable. */
export function LabelChip({
  name,
  color,
  onRemove,
  className,
}: {
  name: string
  color: string
  onRemove?: () => void
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex h-5 max-w-full items-center gap-1 rounded-full border bg-background px-1.5 text-[11px] text-muted-foreground',
        className,
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <span className="truncate">{name}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove label ${name}`}
          className="-me-0.5 rounded-full p-0.5 hover:bg-accent hover:text-foreground"
        >
          <X className="size-2.5" />
        </button>
      )}
    </span>
  )
}

/**
 * Who handles a chat, in one list: the sales agent (it replies by itself) or a teammate (the AI stops), or nobody
 * yet (it waits in Handed over). Replaces a separate assignee picker and "Take over" button.
 */
export function HandledByPicker({
  aiEnabled,
  assigneeId,
  onChange,
  children,
  align = 'end',
}: {
  aiEnabled: boolean
  assigneeId: string | null
  onChange: (next: { handler: 'agent' } | { handler: 'person'; userId: string | null }) => void
  children: ReactNode
  align?: 'start' | 'end'
}) {
  const [open, setOpen] = useState(false)
  const { data: users = [] } = useQuery(usersQuery)
  const { nameOf } = useAgents()
  const agent = nameOf('sales')
  const pick = (next: Parameters<typeof onChange>[0]) => {
    setOpen(false)
    onChange(next)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-64 p-0">
        <Command>
          <CommandInput placeholder="Hand to…" className="h-9 text-[13px]" />
          <CommandList>
            <CommandEmpty>No one found.</CommandEmpty>
            <CommandGroup heading="AI">
              <CommandItem value={agent} onSelect={() => pick({ handler: 'agent' })} className="text-[13px]">
                <AgentAvatar name={agent} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{agent}</span>
                  <span className="text-[11px] text-muted-foreground">Replies by itself</span>
                </span>
                {aiEnabled && <Check className="ms-auto size-3.5" />}
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading="Teammates">
              {users.map((u) => (
                <CommandItem
                  key={u.id}
                  value={`${u.name} ${u.email}`}
                  onSelect={() => pick({ handler: 'person', userId: u.id })}
                  className="text-[13px]"
                >
                  <ContactAvatar name={u.name || u.email} size="sm" className="[&>span]:size-5" />
                  <span className="truncate">{u.name}</span>
                  {!aiEnabled && assigneeId === u.id && <Check className="ms-auto size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup>
              <CommandItem
                value="Nobody yet"
                onSelect={() => pick({ handler: 'person', userId: null })}
                className="text-[13px]"
              >
                <span className="flex size-5 items-center justify-center rounded-full border border-dashed">
                  <UserRound className="size-3 text-muted-foreground" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span>Nobody yet</span>
                  <span className="text-[11px] text-muted-foreground">Waits in Handed over</span>
                </span>
                {!aiEnabled && !assigneeId && <Check className="ms-auto size-3.5" />}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** An AI agent's avatar: its initial on coral, beside teammates' photos. `working` adds a live dot while it writes. */
export function AgentAvatar({ name, working, className }: { name: string; working?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'relative flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-[10px] font-semibold text-primary',
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase() || 'A'}
      {working && (
        <span className="absolute -end-0.5 -top-0.5 flex size-2">
          <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" />
          <span className="relative size-2 rounded-full bg-success ring-2 ring-background" />
        </span>
      )}
    </span>
  )
}

/** Choose a teammate (or nobody) for a conversation. */
export function AssigneePicker({
  value,
  onChange,
  children,
  align = 'end',
  noneLabel = 'Unassigned',
}: {
  value: string | null
  onChange: (userId: string | null) => void
  children: ReactNode
  align?: 'start' | 'end'
  /** What "no one" is called here, e.g. "Whoever is free" for a backup. */
  noneLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const { data: users = [] } = useQuery(usersQuery)
  const pick = (id: string | null) => {
    setOpen(false)
    if (id !== value) onChange(id)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-0">
        <Command>
          <CommandInput placeholder="Assign to…" className="h-9 text-[13px]" />
          <CommandList>
            <CommandEmpty>No teammate found.</CommandEmpty>
            <CommandGroup>
              <CommandItem value={noneLabel} onSelect={() => pick(null)} className="text-[13px]">
                <span className="flex size-5 items-center justify-center rounded-full border border-dashed">
                  <UserRound className="size-3 text-muted-foreground" />
                </span>
                {noneLabel}
                {value === null && <Check className="ms-auto size-3.5" />}
              </CommandItem>
              {users.map((u) => (
                <CommandItem
                  key={u.id}
                  value={`${u.name} ${u.email}`}
                  onSelect={() => pick(u.id)}
                  className="text-[13px]"
                >
                  <ContactAvatar name={u.name || u.email} size="sm" className="[&>span]:size-5" />
                  <span className="truncate">{u.name}</span>
                  {value === u.id && <Check className="ms-auto size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

const NEW_LABEL_COLORS = ['#3B82F6', '#16A34A', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#DB2777']

/** Toggle labels on a conversation; admins can also create a new label by typing it. */
export function LabelPicker({
  value,
  onChange,
  children,
}: {
  value: string[]
  onChange: (labels: string[]) => void
  children: ReactNode
}) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const { data: labels = [] } = useQuery(labelsQuery)
  const create = useMutation({
    mutationFn: (name: string) =>
      createLabel({ name, color: NEW_LABEL_COLORS[labels.length % NEW_LABEL_COLORS.length] ?? FALLBACK_COLOR }),
    onSuccess: (label: LabelItem) => {
      void queryClient.invalidateQueries({ queryKey: ['labels'] })
      onChange([...value, label.name])
      setSearch('')
    },
  })

  const toggle = (name: string) => onChange(value.includes(name) ? value.filter((l) => l !== name) : [...value, name])
  const trimmed = search.trim()
  const exists = labels.some((l) => l.name.toLowerCase() === trimmed.toLowerCase())

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <Command>
          <CommandInput
            placeholder="Find or add a label…"
            value={search}
            onValueChange={setSearch}
            className="h-9 text-[13px]"
          />
          <CommandList>
            <CommandEmpty>
              {ability.can('create', 'Label') ? 'Type a name to create it.' : 'No label found.'}
            </CommandEmpty>
            <CommandGroup>
              {labels.map((l) => (
                <CommandItem key={l.id} value={l.name} onSelect={() => toggle(l.name)} className="text-[13px]">
                  <span className="size-2 rounded-full" style={{ backgroundColor: l.color }} />
                  <span className="truncate">{l.name}</span>
                  {value.includes(l.name) && <Check className="ms-auto size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
            {trimmed && !exists && ability.can('create', 'Label') && (
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value={`create ${trimmed}`}
                  onSelect={() => create.mutate(trimmed)}
                  className="text-[13px]"
                >
                  <Plus className="size-3.5" />
                  Create “{trimmed}”
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
