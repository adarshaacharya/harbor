import { Outlet, useRouterState } from '@tanstack/react-router'
import { ConfirmPasswordProvider } from '@/components/secret-value'
import { Shortcuts } from '@/components/shortcuts'
import { SkipToMain } from '@/components/skip-to-main'
import { RealtimeProvider } from '@/context/realtime-provider'
import { SearchProvider } from '@/context/search-provider'
import { KeepRuleDialog } from '@/features/inbox/keep-rule'
import { LiveAlerts } from '@/features/notifications/live-alerts'
import { useShopId } from '@/lib/shop'
import { cn } from '@/lib/utils'
import { AppRail, TabBar } from './app-rail'
import { ShopColor } from './shop-color'
import { TopBar } from './top-bar'

type AuthenticatedLayoutProps = {
  children?: React.ReactNode
}

export function AuthenticatedLayout({ children }: AuthenticatedLayoutProps) {
  // On phones an open chat takes the whole screen, like WhatsApp; the back button leads out.
  const inThread = useRouterState({ select: (s) => /^\/inbox\/[^/]+/.test(s.location.pathname) })
  // Switching shops remounts everything below, so no state or live connection from the old shop survives.
  const shopId = useShopId()
  return (
    <RealtimeProvider key={shopId}>
      <SearchProvider>
        <ConfirmPasswordProvider>
          <SkipToMain />
          <ShopColor />
          <LiveAlerts />
          <Shortcuts />
          <KeepRuleDialog />
          {/* On desktop the work area is one framed panel on the grey app background, like Twenty. */}
          <div className="flex h-svh overflow-hidden bg-background md:bg-sidebar">
            <AppRail />
            <div className="flex min-w-0 flex-1 flex-col md:my-2 md:me-2 md:overflow-hidden md:rounded-lg md:border md:bg-background">
              <div className={cn(inThread && 'max-md:hidden')}>
                <TopBar />
              </div>
              <div id="content" className="@container/content flex min-h-0 flex-1 flex-col">
                {children ?? <Outlet />}
              </div>
              {!inThread && <TabBar />}
            </div>
          </div>
        </ConfirmPasswordProvider>
      </SearchProvider>
    </RealtimeProvider>
  )
}
