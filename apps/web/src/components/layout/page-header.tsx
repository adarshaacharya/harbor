import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type PageHeaderProps = {
  title: ReactNode
  /** What the page is for; shown as the title's tooltip, not as a line of text. */
  description?: string
  /** Right-aligned actions, e.g. "Add product". */
  actions?: ReactNode
  className?: string
}

/** A slim title bar at the top of a page: the title on the left, actions on the right. */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div className={cn('flex h-14 shrink-0 items-center gap-3 px-4 md:px-6', className)}>
      <h1
        title={description}
        className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-[-0.01em] text-foreground"
      >
        {title}
      </h1>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
