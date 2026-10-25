import type { ReactNode } from 'react'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { cn } from '@/lib/utils'

type PageHeaderProps = {
  title: ReactNode
  /** Small inline context after the title, e.g. a count or live status. */
  meta?: ReactNode
  /** Right-aligned actions. */
  actions?: ReactNode
  className?: string
}

/** The slim bar at the top of every page inside the content panel. */
export function PageHeader({ title, meta, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('flex h-12 shrink-0 items-center gap-2 border-b px-3 md:px-4', className)}>
      <SidebarTrigger className="-ms-1 md:hidden" />
      <h1 className="truncate text-sm font-semibold">{title}</h1>
      {meta && <div className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">{meta}</div>}
      {actions && <div className="ms-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}
