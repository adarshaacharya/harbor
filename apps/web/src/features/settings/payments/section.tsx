import type { ReactNode } from 'react'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

/** One kind of payment on the page: what it is, who confirms the money, a switch, and its details when on. */
export function Section({
  icon,
  title,
  desc,
  tag,
  on,
  canEdit,
  busy,
  onToggle,
  children,
}: {
  icon: ReactNode
  title: string
  desc: string
  tag: string
  /** Undefined: the section has no switch of its own. */
  on?: boolean
  canEdit: boolean
  busy?: boolean
  onToggle?: (on: boolean) => void
  children?: ReactNode
}) {
  return (
    <section className={cn('rounded-xl border bg-card transition-colors', on && 'border-foreground/15')}>
      <div className="flex items-center gap-3 p-3.5">
        <span className={cn('transition-opacity', on === false && 'opacity-60')}>{icon}</span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex flex-wrap items-center gap-x-2 font-medium text-foreground">
            {title}
            <span className="text-[11px] font-normal text-muted-foreground">{tag}</span>
          </span>
          <span className="text-xs text-muted-foreground">{desc}</span>
        </div>
        {on !== undefined && onToggle && (
          <Switch aria-label={title} checked={on} disabled={!canEdit || busy} onCheckedChange={onToggle} />
        )}
      </div>
      {children && <div className="border-t px-3.5 empty:hidden">{children}</div>}
    </section>
  )
}
