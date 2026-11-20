import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { Ellipsis } from 'lucide-react'
import { useState } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShopSwitcher } from '@/features/shops/shop-switcher'
import { useAbility } from '@/hooks/use-ability'
import { bookingServicesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { sidebarData } from './data/sidebar-data'
import type { NavLink } from './types'
import { type NavSource, useNavBadges, useNavLive, useNavSources } from './use-nav-badges'
import { UserMenu } from './user-menu'

const allItems = sidebarData.navGroups.flatMap((g) => g.items) as NavLink[]

/** The nav items this person may open, and that the shop has set up. */
function useMainItems() {
  const ability = useAbility()
  const { data: services = [] } = useQuery(bookingServicesQuery)
  return allItems.filter(
    (item) => (!item.can || ability.can(...item.can)) && (item.needs !== 'services' || services.length > 0),
  )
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

/** The tabs always on a phone's bottom bar; the rest are under More. */
const PHONE_TABS = ['/inbox', '/assistant', '/tasks', '/orders']

/** Phone navigation: four tabs and More, which opens the other pages from the bottom. */
export function TabBar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const badges = useNavBadges()
  const mainItems = useMainItems()
  const [moreOpen, setMoreOpen] = useState(false)
  const all = [...mainItems, ...sidebarData.footerItems] as NavLink[]
  const tabs = all.filter((i) => PHONE_TABS.includes(String(i.url)))
  const more = all.filter((i) => !PHONE_TABS.includes(String(i.url)))
  const isActive = (url: string) => pathname === url || pathname.startsWith(`${url}/`)
  const moreActive = more.some((i) => isActive(String(i.url)))
  const moreBadge = more.some((i) => badges[String(i.url)])

  return (
    <nav
      aria-label="Main"
      className="grid shrink-0 grid-cols-5 border-t bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((item) => (
        <Link
          key={item.title}
          to={item.url}
          aria-current={isActive(String(item.url)) ? 'page' : undefined}
          className={tabClass(isActive(String(item.url)))}
        >
          <TabIcon icon={item.icon} badge={badges[String(item.url)]} />
          <span>{item.title}</span>
        </Link>
      ))}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetTrigger className={tabClass(moreActive || moreOpen)}>
          <TabIcon icon={Ellipsis} dot={moreBadge} />
          <span>More</span>
        </SheetTrigger>
        <SheetContent side="bottom" className="rounded-t-2xl pb-[max(env(safe-area-inset-bottom),1rem)]">
          <SheetHeader className="sr-only">
            <SheetTitle>More</SheetTitle>
          </SheetHeader>
          <div className="grid grid-cols-4 gap-y-1 px-2 pt-10">
            {more.map((item) => (
              <Link
                key={item.title}
                to={item.url}
                onClick={() => setMoreOpen(false)}
                aria-current={isActive(String(item.url)) ? 'page' : undefined}
                className={cn(tabClass(isActive(String(item.url))), 'rounded-xl active:bg-sidebar-accent')}
              >
                <TabIcon icon={item.icon} badge={badges[String(item.url)]} />
                <span>{item.title}</span>
              </Link>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  )
}

const tabClass = (active: boolean) =>
  cn(
    'flex h-15 flex-col items-center justify-center gap-0.75 text-[11px] font-medium text-muted-foreground outline-none',
    active && 'font-semibold text-foreground',
  )

function TabIcon({ icon: Icon, badge, dot }: { icon?: React.ElementType; badge?: number; dot?: boolean }) {
  return (
    <span className="relative flex">
      {Icon && <Icon className="size-5" />}
      {badge ? (
        <span className="absolute -end-2.5 -top-1.25 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums ring-2 ring-sidebar">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : dot ? (
        <span className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-sidebar">
          <span className="sr-only">Something waiting</span>
        </span>
      ) : null}
    </span>
  )
}
