import { SearchIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label: string
  className?: string
}) {
  return (
    <label className={cn('relative flex w-full items-center', className)}>
      <span className="sr-only">{label}</span>
      <SearchIcon className="pointer-events-none absolute start-2.5 size-3.5 text-faint-foreground" />
      <input
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-lg border bg-background ps-8 pe-2.5 text-base outline-none transition-colors placeholder:text-faint-foreground focus-visible:border-faint-foreground md:h-8 md:text-[13px]"
      />
    </label>
  )
}
