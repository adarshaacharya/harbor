import { Check, ChevronsUpDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const names = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: 'currency' })
  } catch {
    return null
  }
})()

/** "Chinese Yuan" for "CNY", in the owner's language. */
export const currencyName = (code: string) => names?.of(code) ?? code

/** The money most shops in a time zone count in, for a first guess. */
const CURRENCY_BY_ZONE: Record<string, string> = {
  'Asia/Kathmandu': 'NPR',
  'Asia/Katmandu': 'NPR',
  'Asia/Kolkata': 'INR',
  'Asia/Calcutta': 'INR',
  'Asia/Dhaka': 'BDT',
  'Asia/Karachi': 'PKR',
  'Asia/Colombo': 'LKR',
  'Asia/Thimphu': 'BTN',
  'Asia/Shanghai': 'CNY',
  'Asia/Hong_Kong': 'HKD',
  'Asia/Tokyo': 'JPY',
  'Asia/Seoul': 'KRW',
  'Asia/Singapore': 'SGD',
  'Asia/Bangkok': 'THB',
  'Asia/Jakarta': 'IDR',
  'Asia/Manila': 'PHP',
  'Asia/Kuala_Lumpur': 'MYR',
  'Asia/Dubai': 'AED',
  'Asia/Riyadh': 'SAR',
  'Asia/Qatar': 'QAR',
  'Europe/London': 'GBP',
  'Europe/Istanbul': 'TRY',
  'Africa/Lagos': 'NGN',
  'Africa/Nairobi': 'KES',
  'Africa/Johannesburg': 'ZAR',
  'America/Sao_Paulo': 'BRL',
  'America/Mexico_City': 'MXN',
  'America/Toronto': 'CAD',
  'Australia/Sydney': 'AUD',
  'Australia/Melbourne': 'AUD',
}
export const guessCurrency = (zone: string) =>
  CURRENCY_BY_ZONE[zone] ?? (zone.startsWith('Europe/') ? 'EUR' : undefined)

/** Searchable list of every currency, by code or name. */
export function CurrencyPicker({
  id,
  value,
  onChange,
  disabled,
}: {
  id?: string
  value: string
  onChange: (code: string) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const currencies = useMemo(() => {
    const all = Intl.supportedValuesOf('currency')
    return (all.includes(value) ? all : [value, ...all]).map((code) => ({ code, name: currencyName(code) }))
  }, [value])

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
            {value} <span className="text-muted-foreground">{currencyName(value)}</span>
          </span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
        <Command>
          <CommandInput placeholder="Search a currency or country…" className="h-9 text-[13px]" />
          <CommandList className="max-h-64">
            <CommandEmpty>No currency found.</CommandEmpty>
            {currencies.map(({ code, name }) => (
              <CommandItem
                key={code}
                value={`${code} ${name}`}
                onSelect={() => {
                  onChange(code)
                  setOpen(false)
                }}
                className="text-[13px]"
              >
                <span className="w-10 shrink-0 font-medium tabular-nums">{code}</span>
                <span className="flex-1 truncate text-muted-foreground">{name}</span>
                {code === value && <Check className="size-3.5" />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
