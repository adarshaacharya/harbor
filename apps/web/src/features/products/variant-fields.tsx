import { ImageIcon, Minus, Plus, X } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { ProductThumb } from './product-thumb'

/** Which photo shows this option ("the red one"): the AI sends it first when a customer asks for it. */
export function VariantPhoto({
  label,
  name,
  images,
  value,
  onChange,
  disabled,
}: {
  /** The variant, for screen readers. */
  label: string
  /** The product, for the thumbnails' alt text. */
  name: string
  images: string[]
  value: string | null
  onChange: (image: string | null) => void
  disabled?: boolean
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={`Photo for ${label}`}
          title={value ? 'Its photo' : 'Pick its photo'}
          className="shrink-0 rounded-md focus-visible:ring-2 focus-visible:ring-ring"
        >
          {value ? (
            <ProductThumb name={name} src={value} className="size-8" />
          ) : (
            <span className="flex size-8 items-center justify-center rounded-md border border-dashed text-muted-foreground">
              <ImageIcon className="size-3.5" />
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto p-2">
        <div className="grid grid-cols-4 gap-1.5">
          {images.map((src, i) => (
            <DropdownMenuItem key={src} asChild className="p-0">
              <button
                type="button"
                aria-label={`Photo ${i + 1}`}
                onClick={() => onChange(src)}
                className={src === value ? 'rounded-md ring-2 ring-primary' : 'rounded-md'}
              >
                <ProductThumb name={name} src={src} className="size-14" />
              </button>
            </DropdownMenuItem>
          ))}
        </div>
        {value && (
          <DropdownMenuItem className="mt-1.5" onClick={() => onChange(null)}>
            <X />
            No photo
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A stock count with − and +, as typed; the page's Save keeps it. */
export function StockInput({
  label,
  value,
  onChange,
  onBlur,
  disabled,
  invalid,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  disabled?: boolean
  invalid?: boolean
}) {
  const n = Number(value) || 0
  return (
    <span
      className={cn(
        'flex h-8 items-center rounded-lg border bg-background',
        invalid && 'border-destructive',
        disabled && 'opacity-50',
      )}
    >
      <button
        type="button"
        aria-label={`One less ${label}`}
        disabled={disabled || n <= 0}
        onClick={() => onChange(String(n - 1))}
        className="flex h-full w-7 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-35"
      >
        <Minus className="size-3" />
      </button>
      <input
        aria-label={`Stock for ${label}`}
        value={value}
        inputMode="numeric"
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        onBlur={onBlur}
        className="h-full w-9 bg-transparent text-center font-medium tabular-nums outline-none"
      />
      <button
        type="button"
        aria-label={`One more ${label}`}
        disabled={disabled}
        onClick={() => onChange(String(n + 1))}
        className="flex h-full w-7 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-35"
      >
        <Plus className="size-3" />
      </button>
    </span>
  )
}

/**
 * What each variant cost the shop: only owners see it, and the AI never bargains below it. Editable on synced
 * products too, since stores and sheets don't carry costs. `value` holds only what was changed here.
 */
export function CostRows({
  rows,
  saved,
  value,
  onChange,
}: {
  rows: { id: string; label: string; price: string }[]
  saved: Record<string, number | null>
  value: Record<string, string>
  onChange: (costs: Record<string, string>) => void
}) {
  if (!rows.length) return null
  return (
    <section className="flex flex-col gap-2">
      <span className="flex items-baseline gap-2">
        <span className="font-medium text-foreground">Cost</span>
        <span className="text-xs text-muted-foreground">Only you see this. The AI never bargains below it.</span>
      </span>
      <div className="overflow-hidden rounded-[10px] border">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-3 border-b px-2.5 py-1.5 last:border-b-0">
            <span className="min-w-0 flex-1 truncate text-foreground">{r.label}</span>
            <span className="text-xs text-muted-foreground tabular-nums">sells at {r.price}</span>
            <Input
              aria-label={`${r.label} cost`}
              inputMode="decimal"
              placeholder="Cost"
              value={value[r.id] ?? (saved[r.id] == null ? '' : String(saved[r.id]))}
              onChange={(e) => onChange({ ...value, [r.id]: e.target.value.replace(/[^\d.]/g, '') })}
              className="h-8 w-28 text-end tabular-nums"
            />
          </div>
        ))}
      </div>
    </section>
  )
}
