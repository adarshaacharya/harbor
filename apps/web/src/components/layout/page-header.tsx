import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type PageHeaderProps = {
  title: ReactNode
  /** One line under the title saying what the page is for. Hidden on phones. */
  description?: ReactNode
  /** Right-aligned actions, e.g. "Add product". */
  actions?: ReactNode
  className?: string
}

/** Page title block at the top of a scrolling page, like Linear and Stripe. */
export function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  return (
    <div className={cn('flex shrink-0 items-end gap-4 px-4 pt-4 pb-1 md:px-7 md:pt-5.5 md:pb-4.5', className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-foreground md:text-xl md:tracking-[-0.015em]">
          {title}
        </h1>
        {description && <p className="hidden text-muted-foreground md:block">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
