import type { CSSProperties } from 'react'
import { hueFor } from '@/features/inbox/channel'
import { cn } from '@/lib/utils'

/**
 * A product's cover photo, or a striped tile in the product's own colour until it has one.
 * Size comes from className (e.g. "size-11 rounded-lg").
 */
export function ProductThumb({ name, src, className }: { name: string; src?: string | null; className?: string }) {
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        className={cn('shrink-0 rounded-md border bg-muted object-cover', className)}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      style={{ '--thumb-h': hueFor(name) } as CSSProperties}
      className={cn(
        'block shrink-0 rounded-md border',
        'border-[oklch(0.87_0.04_var(--thumb-h))] [background:repeating-linear-gradient(135deg,oklch(0.92_0.035_var(--thumb-h))_0_3px,oklch(0.965_0.016_var(--thumb-h))_3px_6px)]',
        'dark:border-[oklch(0.4_0.04_var(--thumb-h))] dark:[background:repeating-linear-gradient(135deg,oklch(0.34_0.04_var(--thumb-h))_0_3px,oklch(0.29_0.028_var(--thumb-h))_3px_6px)]',
        className,
      )}
    />
  )
}
