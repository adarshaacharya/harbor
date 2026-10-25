import { useQuery } from '@tanstack/react-query'
import { Search, Zap } from 'lucide-react'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { useLayout } from '@/context/layout-provider'
import { useSearch } from '@/context/search-provider'
import { useCurrentUser } from '@/hooks/use-current-user'
import { orderCountsQuery } from '@/lib/api'
import { sidebarData } from './data/sidebar-data'
import { NavGroup } from './nav-group'
import { NavUser } from './nav-user'

export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const { setOpen: setSearchOpen } = useSearch()
  const user = useCurrentUser()
  // Orders waiting for approval show as a count next to Orders.
  const { data: counts } = useQuery(orderCountsQuery)
  const pending = counts?.pending ?? 0
  const navGroups = sidebarData.navGroups.map((group) => ({
    ...group,
    items: group.items.map((item) =>
      item.url === '/orders' && pending > 0 ? { ...item, badge: String(pending) } : item,
    ),
  }))

  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader className="gap-1 pb-0">
        <div className="flex h-10 items-center gap-2 px-1.5 group-data-[collapsible=icon]:px-0">
          <div className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Zap className="size-3.5" fill="currentColor" />
          </div>
          <span className="truncate text-[13px] font-semibold text-sidebar-accent-foreground group-data-[collapsible=icon]:hidden">
            Omnichannel
          </span>
          <SidebarTrigger className="ms-auto size-7 text-muted-foreground group-data-[collapsible=icon]:hidden max-md:hidden" />
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Search (⌘K)"
              onClick={() => setSearchOpen(true)}
              className="text-muted-foreground"
              aria-keyshortcuts="Meta+K Control+K"
            >
              <Search />
              <span>Search</span>
              <kbd className="ms-auto rounded border bg-background px-1 font-sans text-[10px] text-faint-foreground group-data-[collapsible=icon]:hidden">
                ⌘K
              </kbd>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map((props) => (
          <NavGroup key={props.title || 'main'} {...props} />
        ))}
        <div className="mt-auto">
          <NavGroup title="" items={sidebarData.footerItems} />
        </div>
      </SidebarContent>
      <SidebarFooter>{user && <NavUser user={user} />}</SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
