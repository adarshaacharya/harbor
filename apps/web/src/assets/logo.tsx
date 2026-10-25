import { Zap } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Omnichannel mark: a bolt in a rounded coral tile. */
export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex size-7 items-center justify-center rounded-lg bg-primary text-primary-foreground',
        className,
      )}
    >
      <Zap className="size-4" fill="currentColor" />
    </span>
  )
}
