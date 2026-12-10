import type { RoutineTrigger } from '@harbor/shared'
import { CalendarClock, Repeat, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A clock for scheduled routines, a bolt for ones that start on an event. */
export function TriggerIcon({
  trigger,
  size = 'md',
  className,
}: {
  trigger: RoutineTrigger
  /** lg: a card's tile, the same as the skill cards'. */
  size?: 'md' | 'lg'
  className?: string
}) {
  const Icon = trigger.type === 'event' ? Zap : trigger.type === 'hourly' ? Repeat : CalendarClock
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center text-muted-foreground',
        size === 'lg' ? 'size-10 rounded-[10px] border bg-background' : 'size-8 rounded-[8px] bg-muted',
        className,
      )}
    >
      <Icon className={size === 'lg' ? 'size-4.5' : 'size-4'} />
    </span>
  )
}
