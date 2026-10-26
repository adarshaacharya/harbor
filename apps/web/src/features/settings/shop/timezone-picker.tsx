import { Check, ChevronsUpDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

/** "UTC+05:45" for a zone, right now. */
function offset(zone: string) {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(new Date())
      .find((p) => p.type === 'timeZoneName')
    return part?.value.replace('GMT', 'UTC') || 'UTC'
  } catch {
    return ''
  }
}

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Searchable list of every IANA time zone, with its current UTC offset. */
export function TimezonePicker({
  id,
  value,
  onChange,
  disabled,
}: {
  id?: string
  value: string
  onChange: (zone: string) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone')
    return (all.includes('UTC') ? all : ['UTC', ...all]).map((zone) => ({ zone, offset: offset(zone) }))
  }, [])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          disabled={disabled}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">
            {value.replaceAll('_', ' ')} <span className="text-muted-foreground">{offset(value)}</span>
          </span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
        <Command>
          <CommandInput placeholder="Search a city or region…" className="h-9 text-[13px]" />
          <CommandList className="max-h-64">
            <CommandEmpty>No time zone found.</CommandEmpty>
            {zones.map(({ zone, offset: off }) => (
              <CommandItem
                key={zone}
                value={`${zone} ${zone.replaceAll('_', ' ')} ${off}`}
                onSelect={() => {
                  onChange(zone)
                  setOpen(false)
                }}
                className="text-[13px]"
              >
                <span className="flex-1 truncate">{zone.replaceAll('_', ' ')}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{off}</span>
                {zone === value && <Check className="size-3.5" />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
