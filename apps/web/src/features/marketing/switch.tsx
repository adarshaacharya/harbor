import { Link, useRouterState } from '@tanstack/react-router'
import { cn } from '@/lib/utils'

/**
 * Marketing is posting and broadcasting, one rail item (Intercom's Outbound, Shopify's Marketing): the page title
 * switches between the two, each keeping its own tabs.
 */
export function MarketingSwitch() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return (
    <span className="flex items-center gap-3">
      {(
        [
          ['/posts', 'Posts'],
          ['/broadcasts', 'Broadcasts'],
        ] as const
      ).map(([to, label]) => (
        <Link
          key={to}
          to={to}
          aria-current={pathname.startsWith(to) ? 'page' : undefined}
          className={cn(
            pathname.startsWith(to) ? 'text-foreground' : 'font-medium text-muted-foreground hover:text-foreground',
          )}
        >
          {label}
        </Link>
      ))}
    </span>
  )
}
