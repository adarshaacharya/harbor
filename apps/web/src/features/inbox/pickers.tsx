import type { LabelItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, UserRound, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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

/** Choose a teammate (or nobody) for a conversation. */
export function AssigneePicker({
  value,
  onChange,
  children,
  align = 'end',
}: {
  value: string | null
  onChange: (userId: string | null) => void
  children: ReactNode
  align?: 'start' | 'end'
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
              <CommandItem value="Unassigned" onSelect={() => pick(null)} className="text-[13px]">
                <span className="flex size-5 items-center justify-center rounded-full border border-dashed">
                  <UserRound className="size-3 text-muted-foreground" />
                </span>
                Unassigned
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
