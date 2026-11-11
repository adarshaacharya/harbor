import { Link, type LinkOptions } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Back = LinkOptions & { label: string }

type PageHeaderProps = {
  title: ReactNode
  /** What the page is for; shown as the title's tooltip, not as a line of text. */
  description?: string
  /** Right-aligned actions, e.g. "Add product". */
  actions?: ReactNode
  /** The page this one sits under, shown before the title as a link; takes `params` and `search` like `Link`. */
  back?: Back
  className?: string
}

/**
 * The bar at the top of every page, the same height and type everywhere (as on Tasks and Inbox): the title on the
 * left, actions on the right, a line below. `back` turns the title into a trail ("Products › Hoodie"); a page
 * under another has its own big heading, so the trail is a nav, not the page's h1.
 */
export function PageHeader({ title, description, actions, back, className }: PageHeaderProps) {
  const Title = back ? 'nav' : 'h1'
  return (
    <div className={cn('flex h-12 shrink-0 items-center gap-3 border-b px-4 md:px-6', className)}>
      <Title
        aria-label={back ? 'Where you are' : undefined}
        title={description}
        className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[15px] font-semibold tracking-[-0.01em] text-foreground"
      >
        {back && <BackLink {...back} />}
        <span className="min-w-0 truncate">{title}</span>
      </Title>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

function BackLink({ label, ...link }: Back) {
  return (
    <>
      <Link {...link} className="shrink-0 font-normal text-muted-foreground hover:text-foreground">
        {label}
      </Link>
      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint-foreground" />
    </>
  )
}
