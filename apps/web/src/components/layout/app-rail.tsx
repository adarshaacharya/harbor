import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { Ellipsis } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShopSwitcher } from '@/features/shops/shop-switcher'
import { useAbility } from '@/hooks/use-ability'
import { bookingServicesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { sidebarData } from './data/sidebar-data'
import type { NavLink } from './types'
import { type NavSource, useNavBadges, useNavDots, useNavLive, useNavSources } from './use-nav-badges'
import { UserMenu } from './user-menu'

const allItems = sidebarData.navGroups.flatMap((g) => g.items) as NavLink[]

/** Whether this person may open the item and the shop has it set up. */
function useShown() {
  const ability = useAbility()
  const { data: services = [] } = useQuery(bookingServicesQuery)
  return (item: NavLink) =>
    (!item.can || ability.can(...item.can)) && (item.needs !== 'services' || services.length > 0)
}

/** The nav items this person may open, and that the shop has set up (the phone tab bar's list). */
function useMainItems() {
  const shown = useShown()
  return allItems.filter(shown)
}

/**
 * One page in the desktop sidebar. Under 1280px it's a rail tile (icon, label under it, count on the icon); wider, a
 * row with the label and a grey count at the end, like Linear.
 */
function RailItem({
  item,
  active,
  badge,
  dot,
  live,
  source,
}: {
  item: NavLink
  active: boolean
  badge?: number
  /** Something waits, without a count. */
  dot?: boolean
  live?: boolean
  source?: NavSource
}) {
  const Icon = item.icon
  const count = badge ? (badge > 99 ? '99+' : badge) : null
  const link = (
    <Link
      to={item.url}
      title={source ? undefined : item.title}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex w-14 shrink-0 flex-col items-center gap-0.75 rounded-lg py-1.5 text-muted-foreground short:py-0.5 outline-none transition-colors hover:text-foreground focus-visible:[&>span:first-child]:ring-2 focus-visible:[&>span:first-child]:ring-ring/50',
        'xl:h-8 xl:w-full xl:flex-row xl:gap-2.5 xl:rounded-md xl:px-2 xl:py-0 xl:text-sidebar-foreground xl:hover:bg-sidebar-accent xl:focus-visible:ring-2 xl:focus-visible:ring-ring/50',
        active &&
          'text-foreground xl:bg-background xl:text-foreground xl:shadow-xs xl:ring-1 xl:ring-border xl:hover:bg-background',
      )}
    >
      <span
        className={cn(
          'relative flex h-7.5 w-10 items-center justify-center rounded-lg transition-colors group-hover:bg-sidebar-accent',
          'xl:size-4 xl:rounded-none xl:bg-transparent xl:group-hover:bg-transparent',
          active && 'bg-sidebar-accent',
        )}
      >
        {Icon && <Icon className={cn('size-4.5 xl:size-4 xl:text-muted-foreground', active && 'xl:text-foreground')} />}
        {count ? (
          <span
            className={cn(
              'absolute -end-0.5 -top-0.75 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums ring-2 ring-sidebar xl:hidden',
              // A problem turns the count red rather than hiding it.
              source?.problem ? 'bg-destructive text-white' : 'bg-primary text-primary-foreground',
            )}
          >
            {count}
          </span>
        ) : source?.problem ? (
          <span className="absolute end-0.5 top-0.5 size-2 rounded-full bg-destructive ring-2 ring-sidebar xl:hidden" />
        ) : dot ? (
          <span className="absolute end-0.5 top-0.5 size-2 rounded-full bg-primary ring-2 ring-sidebar xl:hidden" />
        ) : live ? (
          <span className="absolute end-0.5 top-0.5 flex size-2 xl:hidden" title="An agent is working">
            <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60" />
            <span className="relative size-2 rounded-full bg-success ring-2 ring-sidebar" />
          </span>
        ) : null}
        {source?.logo && (
          <img
            src={source.logo}
            alt=""
            className="absolute -end-0.5 -bottom-0.5 size-3.5 rounded-sm bg-sidebar p-px ring-1 ring-sidebar xl:-end-1.5 xl:-bottom-1.5 xl:size-3"
          />
        )}
      </span>
      <span
        className={cn(
          // A short screen (laptop) keeps the rail to icons, so every page fits without scrolling; names show on hover.
          'text-[11px] font-medium short:max-xl:sr-only xl:flex-1 xl:text-[13px] xl:font-normal',
          active && 'font-semibold xl:font-medium',
        )}
      >
        {item.title}
      </span>
      {/* Wide sidebar: the count at the end, grey unless something is wrong; a live dot while an agent works. */}
      {count ? (
        <span
          className={cn(
            'hidden text-xs tabular-nums xl:inline',
            source?.problem ? 'font-medium text-destructive' : 'text-muted-foreground',
          )}
        >
          {count}
        </span>
      ) : source?.problem ? (
        <span className="hidden size-1.5 rounded-full bg-destructive xl:inline" />
      ) : dot ? (
        <span className="hidden size-1.5 rounded-full bg-primary xl:inline" />
      ) : live ? (
        <span className="relative hidden size-1.5 xl:flex" title="An agent is working">
          <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60" />
          <span className="relative size-1.5 rounded-full bg-success" />
        </span>
      ) : null}
      {count && <span className="sr-only">{item.url === '/inbox' ? ' unread' : ' waiting'}</span>}
      {!count && dot && <span className="sr-only">Something waiting</span>}
      {!count && source?.problem && <span className="sr-only">Problem</span>}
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

/**
 * Desktop navigation in three groups: the shop's work, the AI, and growing the shop. A 64px icon rail with labels
 * (Linear, Slack) up to 1280px; wider, a 220px sidebar with names, group headings and grey counts.
 */
export function AppRail() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const badges = useNavBadges()
  const dots = useNavDots()
  const live = useNavLive()
  const sources = useNavSources()
  const shown = useShown()
  const isActive = (url: string) => pathname === url || pathname.startsWith(`${url}/`)
  const current = (item: NavLink) => [String(item.url), ...(item.also ?? [])].some(isActive)
  const groups = sidebarData.navGroups
    .map((g) => ({ title: g.title, items: (g.items as NavLink[]).filter(shown) }))
    .filter((g) => g.items.length)
  const footer = sidebarData.footerItems as NavLink[]
  // Settings isn't lit on a settings page that has its own link here (Channels).
  const footerActive = (item: NavLink) =>
    current(item) && !footer.some((o) => o !== item && String(o.url).startsWith(`${item.url}/`) && current(o))

  return (
    <nav
      aria-label="Main"
      className="hidden w-16 shrink-0 flex-col items-center gap-1 bg-sidebar py-2.5 md:flex xl:w-55 xl:items-stretch xl:gap-px xl:px-2.5"
    >
      <div className="xl:hidden">
        <ShopSwitcher variant="rail" />
      </div>
      <div className="mb-2 hidden xl:block">
        <ShopSwitcher variant="sidebar" />
      </div>
      {/* Only the pages scroll if the screen is shorter still; the shop and Settings stay put. */}
      <div className="no-scrollbar flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto xl:items-stretch xl:gap-px">
        {groups.map((g) => (
          <Fragment key={g.title || 'main'}>
            {g.title && (
              <>
                <span aria-hidden className="my-1 h-px w-8 bg-border xl:hidden" />
                <span className="hidden px-2 pt-3.5 pb-1 text-xs font-medium text-faint-foreground xl:block">
                  {g.title}
                </span>
              </>
            )}
            {g.items.map((item) => (
              <RailItem
                key={item.title}
                item={item}
                active={current(item)}
                badge={badges[String(item.url)]}
                dot={dots[String(item.url)]}
                live={live[String(item.url)]}
                source={sources[String(item.url)]}
              />
            ))}
          </Fragment>
        ))}
      </div>
      {/* Channels and Settings stay put; the avatar sits beside the last one. */}
      <div className="flex shrink-0 flex-col items-center gap-1 pt-2 xl:items-stretch xl:gap-px">
        {footer.slice(0, -1).map((item) => (
          <RailItem key={item.title} item={item} active={footerActive(item)} />
        ))}
        <div className="flex flex-col items-center gap-2.5 short:gap-1 xl:flex-row xl:gap-2 xl:pe-1 xl:[&>a]:w-auto xl:[&>a]:min-w-0 xl:[&>a]:flex-1 [&>button]:shrink-0">
          {footer.slice(-1).map((item) => (
            <RailItem key={item.title} item={item} active={footerActive(item)} />
          ))}
          <UserMenu />
        </div>
      </div>
    </nav>
  )
}

/** The tabs always on a phone's bottom bar; the rest are under More. */
const PHONE_TABS = ['/home', '/inbox', '/assistant', '/orders']

/** Phone navigation: four tabs and More, which opens the other pages from the bottom. */
export function TabBar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const badges = useNavBadges()
  const dots = useNavDots()
  const mainItems = useMainItems()
  const [moreOpen, setMoreOpen] = useState(false)
  const all = [...mainItems, ...sidebarData.footerItems] as NavLink[]
  const tabs = all
    .filter((i) => PHONE_TABS.includes(String(i.url)))
    .sort((a, b) => PHONE_TABS.indexOf(String(a.url)) - PHONE_TABS.indexOf(String(b.url)))
  const more = all.filter((i) => !PHONE_TABS.includes(String(i.url)))
  const isActive = (url: string) => pathname === url || pathname.startsWith(`${url}/`)
  const current = (item: NavLink) => [String(item.url), ...(item.also ?? [])].some(isActive)
  const moreActive = more.some(current)
  const moreBadge = more.some((i) => badges[String(i.url)] || dots[String(i.url)])

  return (
    <nav
      aria-label="Main"
      className="grid shrink-0 grid-cols-5 border-t bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((item) => (
        <Link
          key={item.title}
          to={item.url}
          aria-current={current(item) ? 'page' : undefined}
          className={tabClass(current(item))}
        >
          <TabIcon icon={item.icon} badge={badges[String(item.url)]} dot={dots[String(item.url)]} />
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
                aria-current={current(item) ? 'page' : undefined}
                className={cn(tabClass(current(item)), 'rounded-xl active:bg-sidebar-accent')}
              >
                <TabIcon icon={item.icon} badge={badges[String(item.url)]} dot={dots[String(item.url)]} />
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
