import { cn } from '@/lib/utils'
import { type OrderStage, statusMeta } from './order-utils'

const tone: Record<OrderStage, { pill: string; dot: string }> = {
  pending: { pill: 'bg-primary/10 text-primary', dot: 'bg-primary' },
  confirmed: { pill: 'bg-success/12 text-success-foreground', dot: 'bg-success' },
  fulfilled: { pill: 'bg-muted text-foreground', dot: 'bg-faint-foreground' },
  delivered: { pill: 'bg-muted text-foreground', dot: 'bg-success' },
  returned: { pill: 'bg-destructive/10 text-destructive', dot: 'bg-destructive' },
  cancelled: { pill: 'bg-muted text-muted-foreground', dot: 'bg-faint-foreground' },
}

/** Order status as a dot and label, so it reads at a glance in a long list. */
export function StatusPill({ status, className }: { status: OrderStage; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex h-5.5 items-center gap-1.5 rounded-md px-1.75 text-xs font-medium whitespace-nowrap',
        tone[status].pill,
        className,
      )}
    >
      <span className={cn('size-1.5 rounded-full', tone[status].dot)} />
      {statusMeta[status].label}
    </span>
  )
}
