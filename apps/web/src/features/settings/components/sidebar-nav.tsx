import { Link, useLocation } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { ScrollRow } from '@/components/data/scroll-row'
import { cn } from '@/lib/utils'

type Section = {
  title: string
  items: {
    title: string
    href: string
    icon: LucideIcon
    count?: number
    alert?: boolean
    /** Other pages that belong under this item, e.g. ones it links to. */
    also?: string[]
  }[]
}

/** Settings sections: a list with counts on desktop, a scrolling row of chips on phones. */
export function SidebarNav({ sections }: { sections: Section[] }) {
  const { pathname } = useLocation()

  return (
    <ScrollRow
      as="nav"
      aria-label="Settings"
      className="flex gap-1.5 px-4 pt-3 pb-2.5 md:flex-col md:gap-4.5 md:overflow-visible md:p-0"
    >
      {sections.map((section) => (
        <div key={section.title} className="flex gap-1.5 md:flex-col md:gap-0.5">
          <span className="hidden px-2.5 pb-1 text-xs font-medium text-faint-foreground md:block">{section.title}</span>
          {section.items.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`) || Boolean(item.also?.includes(pathname))
            return (
              <Link
                key={item.href}
                to={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  // Phone: chips
                  'h-9 rounded-full border px-3 font-medium',
                  active ? 'border-foreground bg-foreground text-background' : 'bg-background text-foreground',
                  // Desktop: list rows
                  'md:h-8 md:gap-2.5 md:rounded-[7px] md:border-0 md:px-2.5 md:font-normal',
                  active
                    ? 'md:bg-sidebar-accent md:font-medium md:text-foreground'
                    : 'md:bg-transparent md:text-muted-foreground md:hover:bg-accent md:hover:text-foreground',
                )}
              >
                <item.icon className="size-3.5 md:size-4" />
                <span className="md:flex-1">{item.title}</span>
                {item.alert && (
                  <>
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-destructive" />
                    <span className="sr-only">Needs attention</span>
                  </>
                )}
                {item.count !== undefined && (
                  <span className="hidden text-xs text-faint-foreground tabular-nums md:inline">{item.count}</span>
                )}
              </Link>
            )
          })}
        </div>
      ))}
    </ScrollRow>
  )
}
