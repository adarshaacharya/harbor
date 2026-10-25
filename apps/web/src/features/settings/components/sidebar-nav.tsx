import { Link, useLocation } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

type Section = { title: string; items: { title: string; href: string; icon: LucideIcon }[] }

/** Settings sections: a vertical list on desktop, a scrollable row of pills on phones. */
export function SidebarNav({ sections }: { sections: Section[] }) {
  const { pathname } = useLocation()

  return (
    <nav aria-label="Settings" className="flex gap-1 overflow-x-auto p-2 md:flex-col md:gap-4 md:p-3">
      {sections.map((section) => (
        <div key={section.title} className="flex gap-1 md:flex-col md:gap-0.5">
          <span className="hidden px-2 pb-1 text-xs font-medium text-faint-foreground md:block">{section.title}</span>
          {section.items.map((item) => {
            const active = pathname === item.href
            return (
              <Link
                key={item.href}
                to={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
                  active && 'bg-accent font-medium text-accent-foreground',
                )}
              >
                <item.icon className="size-4" />
                {item.title}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
