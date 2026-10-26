import { Outlet, useRouterState } from '@tanstack/react-router'
import { SkipToMain } from '@/components/skip-to-main'
import { RealtimeProvider } from '@/context/realtime-provider'
import { SearchProvider } from '@/context/search-provider'
import { LiveAlerts } from '@/features/notifications/live-alerts'
import { cn } from '@/lib/utils'
import { AppRail, TabBar } from './app-rail'
import { TopBar } from './top-bar'

type AuthenticatedLayoutProps = {
  children?: React.ReactNode
}

export function AuthenticatedLayout({ children }: AuthenticatedLayoutProps) {
  // On phones an open chat takes the whole screen, like WhatsApp; the back button leads out.
  const inThread = useRouterState({ select: (s) => /^\/inbox\/[^/]+/.test(s.location.pathname) })
  return (
    <RealtimeProvider>
      <SearchProvider>
        <SkipToMain />
        <LiveAlerts />
        <div className="flex h-svh overflow-hidden bg-background">
          <AppRail />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className={cn(inThread && 'max-md:hidden')}>
              <TopBar />
            </div>
            <div id="content" className="@container/content flex min-h-0 flex-1 flex-col">
              {children ?? <Outlet />}
            </div>
            {!inThread && <TabBar />}
          </div>
        </div>
      </SearchProvider>
    </RealtimeProvider>
  )
}
