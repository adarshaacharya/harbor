import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router'
import { lazy, Suspense } from 'react'
import { NavigationProgress } from '@/components/navigation-progress'
import { Toaster } from '@/components/ui/sonner'
import { RootError } from '@/features/errors/general-error'
import { NotFoundError } from '@/features/errors/not-found-error'

// Opt in with VITE_DEVTOOLS=true in apps/web/.env.local. Outside development the import is dropped from the build.
const Devtools =
  import.meta.env.DEV && import.meta.env.VITE_DEVTOOLS === 'true' ? lazy(() => import('@/components/devtools')) : null

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
}>()({
  component: () => {
    return (
      <>
        <NavigationProgress />
        {/* Tables keep their filters, sort and page in the URL (nuqs, through the router). */}
        <NuqsAdapter>
          <Outlet />
        </NuqsAdapter>
        <Toaster duration={5000} />
        {Devtools && (
          <Suspense>
            <Devtools />
          </Suspense>
        )}
      </>
    )
  },
  notFoundComponent: NotFoundError,
  errorComponent: RootError,
})
