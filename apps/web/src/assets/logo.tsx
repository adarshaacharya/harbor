import { cn } from '@/lib/utils'

/**
 * Harbor mark, the same as the landing page and favicon: two piers that make an H with one dot docked between
 * them (the shop), on a tile in the text colour. The svg is cropped to the mark, so `[&_svg]:size-*` sets its size.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex size-7 items-center justify-center rounded-lg bg-foreground text-background',
        className,
      )}
    >
      <svg viewBox="6.8 6.8 18.4 18.4" aria-hidden="true" className="size-4">
        <rect x="7" y="7" width="4.6" height="18" rx="2.3" fill="currentColor" />
        <rect x="20.4" y="7" width="4.6" height="18" rx="2.3" fill="currentColor" />
        <circle cx="16" cy="16" r="2.7" fill="currentColor" />
      </svg>
    </span>
  )
}
