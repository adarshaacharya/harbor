import { Check, ChevronsUpDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

export type MultiSelectOption = { value: string; label: string; icon?: ReactNode }

/**
 * Pick several from a list (shadcn's Combobox on Popover + Command, with ticks): the trigger shows the first pick as a
 * chip and "+N" for the rest; the list stays open while picking.
 */
export function MultiSelect({
  options,
  value,
  onChange,
  label,
  placeholder = 'Choose',
  search = 'Search',
  empty = 'Nothing found',
  className,
  disabled,
}: {
  options: MultiSelectOption[]
  value: string[]
  onChange: (next: string[]) => void
  /** The trigger's name for screen readers, e.g. "Used by". */
  label: string
  placeholder?: string
  search?: string
  empty?: string
  className?: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const picked = options.filter((o) => value.includes(o.value))
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
  const first = picked[0]
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          disabled={disabled}
          className={cn('max-w-full justify-start gap-1.5 font-normal', className)}
        >
          {first ? (
            <>
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                {first.icon}
                <span className="truncate">{first.label}</span>
              </span>
              {picked.length > 1 && (
                <span className="shrink-0 rounded-[5px] bg-muted px-1 text-xs text-muted-foreground tabular-nums">
                  +{picked.length - 1}
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ms-auto size-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <Command>
          <CommandInput placeholder={search} />
          <CommandList>
            <CommandEmpty>{empty}</CommandEmpty>
            {options.map((o) => {
              const on = value.includes(o.value)
              return (
                <CommandItem
                  key={o.value}
                  value={o.label}
                  keywords={[o.value]}
                  onSelect={() => toggle(o.value)}
                  data-checked={on}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
                      on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                    )}
                  >
                    {on && <Check className="size-3 text-current" />}
                  </span>
                  {o.icon}
                  <span className="truncate">{o.label}</span>
                </CommandItem>
              )
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
