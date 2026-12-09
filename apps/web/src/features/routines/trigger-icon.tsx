import type { RoutineTrigger } from '@harbor/shared'
import { CalendarClock, Repeat, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'

/** A clock for scheduled routines, a bolt for ones that start on an event. */
export function TriggerIcon({ trigger, className }: { trigger: RoutineTrigger; className?: string }) {
  const Icon = trigger.type === 'event' ? Zap : trigger.type === 'hourly' ? Repeat : CalendarClock
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground',
        className,
      )}
    >
      <Icon className="size-4" />
    </span>
  )
}
