import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

// Only a problem is red and only waiting on the owner is amber: running is calm grey with a pulsing dot.
const PILL = {
  running: { label: 'Working', tone: 'bg-muted text-foreground', dot: 'bg-primary animate-pulse' },
  needs: { label: 'Needs you', tone: 'bg-warning/14 text-warning-foreground', dot: 'bg-warning' },
  done: { label: 'Done', tone: 'bg-success/12 text-success-foreground', dot: 'bg-current' },
  stopped: { label: 'Stopped', tone: 'bg-destructive/10 text-destructive', dot: 'bg-current' },
  not_started: { label: 'Not started', tone: 'bg-muted text-muted-foreground', dot: 'bg-current' },
  interrupted: { label: 'Interrupted', tone: 'bg-muted text-muted-foreground', dot: 'bg-current' },
} as const

export type WorkStatus = keyof typeof PILL

/** Where a piece of agent work stands, as a soft pill with a dot (pulsing while it runs). */
export function StatusPill({ status, className }: { status: WorkStatus; className?: string }) {
  const pill = PILL[status]
  return (
    <Badge variant="outline" className={cn('shrink-0 gap-1.5 border-transparent font-normal', pill.tone, className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', pill.dot)} />
      {pill.label}
    </Badge>
  )
}
