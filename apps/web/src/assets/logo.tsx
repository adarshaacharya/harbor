import { cn } from '@/lib/utils'

/**
 * Harbor mark, the same as the landing page and favicon: a sheltered basin open to the top right with one dot
 * inside (the shop), on a tile in the text colour. The svg is cropped to the mark, so `[&_svg]:size-*` sets its size.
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
        <path
          d="M20 8h-8.5A3.5 3.5 0 0 0 8 11.5v9a3.5 3.5 0 0 0 3.5 3.5h9a3.5 3.5 0 0 0 3.5-3.5V15"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="16" r="2.3" fill="currentColor" />
      </svg>
    </span>
  )
}
