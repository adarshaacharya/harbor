import { BRAND_COLORS, tooRed } from '@harbor/shared'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * The shop's colour: ink (no colour), a few that read well, or its own. One too close to the red that means a problem
 * is refused by the form.
 */
export function BrandColorPick({
  value,
  onChange,
  disabled,
}: {
  value: string | null
  onChange: (next: string | null) => void
  disabled?: boolean
}) {
  const own = value && !BRAND_COLORS.some((c) => c.hex === value) ? value : null
  const swatch = (hex: string | null, label: string) => {
    const on = value === hex
    return (
      <button
        key={label}
        type="button"
        aria-label={label}
        aria-pressed={on}
        title={label}
        disabled={disabled}
        onClick={() => onChange(hex)}
        className={cn(
          'flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition-shadow',
          on ? 'ring-2 ring-foreground' : 'hover:ring-1 hover:ring-border',
        )}
        style={{ background: hex ?? '#17171a' }}
      >
        {on && <Check className="size-3.5 text-white" />}
      </button>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {swatch(null, 'Ink')}
      {BRAND_COLORS.map((c) => swatch(c.hex, c.label))}
      <label
        className={cn(
          'flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground hover:text-foreground',
          own && 'border-foreground text-foreground',
        )}
      >
        <span className="size-3.5 rounded-full border" style={{ background: own ?? 'transparent' }} />
        {own ? own : 'Your own'}
        <input
          type="color"
          aria-label="Your own colour"
          className="sr-only"
          value={own ?? '#1f6f5c'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      {own && tooRed(own) && <span className="text-xs text-destructive">Too close to the red for problems</span>}
    </div>
  )
}
