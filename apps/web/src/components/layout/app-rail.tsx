import { Link, useRouterState } from '@tanstack/react-router'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShopSwitcher } from '@/features/shops/shop-switcher'
import { useAbility } from '@/hooks/use-ability'
import { cn } from '@/lib/utils'
import { sidebarData } from './data/sidebar-data'
import type { NavLink } from './types'
import { type NavSource, useNavBadges, useNavLive, useNavSources } from './use-nav-badges'
import { UserMenu } from './user-menu'

const allItems = sidebarData.navGroups.flatMap((g) => g.items) as NavLink[]

/** The nav items this person may open. */
function useMainItems() {
  const ability = useAbility()
  return allItems.filter((item) => !item.can || ability.can(...item.can))
}

function RailItem({
  item,
  active,
  badge,
  live,
  source,
}: {
  item: NavLink
  active: boolean
  badge?: number
  live?: boolean
  source?: NavSource
}) {
  const Icon = item.icon
  const link = (
    <Link
      to={item.url}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex w-14 flex-col items-center gap-0.75 rounded-lg py-1.5 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:[&>span:first-child]:ring-2 focus-visible:[&>span:first-child]:ring-ring/50',
        active && 'text-foreground',
      )}
    >
      <span
        className={cn(
          'relative flex h-7.5 w-10 items-center justify-center rounded-lg transition-colors group-hover:bg-sidebar-accent',
          active && 'bg-sidebar-accent',
        )}
      >
        {Icon && <Icon className="size-4.5" />}
        {badge ? (
          <span
            className={cn(
              'absolute -end-0.5 -top-0.75 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums ring-2 ring-sidebar',
              // A problem turns the count red rather than hiding it.
              source?.problem ? 'bg-destructive text-white' : 'bg-primary text-primary-foreground',
            )}
          >
            {badge > 99 ? '99+' : badge}
            <span className="sr-only">{item.url === '/inbox' ? ' unread' : ' waiting'}</span>
          </span>
        ) : source?.problem ? (
          <span className="absolute end-0.5 top-0.5 size-2 rounded-full bg-destructive ring-2 ring-sidebar">
            <span className="sr-only">Problem</span>
          </span>
        ) : live ? (
          <span className="absolute end-0.5 top-0.5 flex size-2" title="An agent is working">
            <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60" />
            <span className="relative size-2 rounded-full bg-success ring-2 ring-sidebar" />
          </span>
        ) : null}
        {source?.logo && (
          <img
            src={source.logo}
            alt=""
            className="absolute -end-0.5 -bottom-0.5 size-3.5 rounded-sm bg-sidebar p-px ring-1 ring-sidebar"
          />
        )}
      </span>
      <span className={cn('text-[11px] font-medium', active && 'font-semibold')}>{item.title}</span>
    </Link>
  )
  if (!source) return link
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{source.tip}</TooltipContent>
    </Tooltip>
  )
}

/** Desktop navigation: a 64px icon rail with labels, like Linear and Slack. */
export function AppRail() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const badges = useNavBadges()
  const live = useNavLive()
  const sources = useNavSources()
  const mainItems = useMainItems()
  const isActive = (url: string) => pathname === url || pathname.startsWith(`${url}/`)

  return (
    <nav aria-label="Main" className="hidden w-16 shrink-0 flex-col items-center gap-1 bg-sidebar py-2.5 md:flex">
      <ShopSwitcher variant="rail" />
      {mainItems.map((item) => (
        <RailItem
          key={item.title}
          item={item}
          active={isActive(String(item.url))}
          badge={badges[String(item.url)]}
          live={live[String(item.url)]}
          source={sources[String(item.url)]}
        />
      ))}
      <div className="mt-auto flex flex-col items-center gap-2.5">
        {sidebarData.footerItems.map((item) => (
          <RailItem key={item.title} item={item} active={isActive(String(item.url))} />
        ))}
        <UserMenu />
      </div>
    </nav>
  )
}

/** Phone navigation: a bottom tab bar with the same four sections. */
export function TabBar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const badges = useNavBadges()
  const mainItems = useMainItems()
  // Five fit a phone; broadcasts are reached from the Customers page and reports from Settings there.
  const items = [
    ...mainItems.filter((i) => i.url !== '/broadcasts' && i.url !== '/reports'),
    ...sidebarData.footerItems,
  ]
  const isActive = (url: string) => pathname === url || pathname.startsWith(`${url}/`)

  return (
    <nav
      aria-label="Main"
      className="grid shrink-0 grid-cols-5 border-t bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {items.map((item) => {
        const Icon = item.icon
        const active = isActive(String(item.url))
        const badge = badges[String(item.url)]
        return (
          <Link
            key={item.title}
            to={item.url}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-15 flex-col items-center justify-center gap-0.75 text-muted-foreground',
              active && 'text-foreground',
            )}
          >
            <span className="relative flex">
              {Icon && <Icon className="size-5" />}
              {badge ? (
                <span className="absolute -end-2.5 -top-1.25 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums ring-2 ring-sidebar">
                  {badge > 99 ? '99+' : badge}
                </span>
              ) : null}
            </span>
            <span className={cn('text-[11px] font-medium', active && 'font-semibold')}>{item.title}</span>
          </Link>
        )
      })}
    </nav>
  )
}
