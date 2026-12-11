import { HotkeysProvider } from '@tanstack/react-hotkeys'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRouter, RouterProvider } from '@tanstack/react-router'
import { MotionConfig } from 'motion/react'
import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'
import { toast } from 'sonner'
import { GeneralError } from '@/features/errors/general-error'
import { registerServiceWorker, watchInstallPrompt } from '@/features/notifications/push'
import { ApiError } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { appHotkeys } from '@/lib/hotkeys'
import { DirectionProvider } from './context/direction-provider'
import { FontProvider } from './context/font-provider'
import { ThemeProvider } from './context/theme-provider'
import { routeTree } from './routeTree.gen'
import './styles/index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 3,
      refetchOnWindowFocus: import.meta.env.PROD,
      staleTime: 10 * 1000,
    },
    mutations: { onError: handleServerError },
  },
  queryCache: new QueryCache({
    onError: (error) => {
      if (error instanceof ApiError && error.status === 401) {
        void router.navigate({ to: '/sign-in', search: { redirect: router.state.location.href } })
      } else if (error instanceof ApiError && error.status >= 500) {
        toast.error('Server error, retrying…')
      }
    },
  }),
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  // A page that fails shows its error in the page area, so the menu stays and the rest of Harbor still works.
  defaultErrorComponent: GeneralError,
})

registerServiceWorker((url) => void router.history.push(url))
watchInstallPrompt()

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const rootElement = document.getElementById('root')
if (rootElement && !rootElement.innerHTML) {
  ReactDOM.createRoot(rootElement).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              {/* Animations calm down for people whose device asks for less motion. */}
              <MotionConfig reducedMotion="user">
                {/* Radix and cmdk mark keys they handle; shortcuts leave those alone. */}
                <HotkeysProvider appHotkeys={appHotkeys} defaultOptions={{ hotkey: { ignoreDefaultPrevented: true } }}>
                  <RouterProvider router={router} />
                </HotkeysProvider>
              </MotionConfig>
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}
