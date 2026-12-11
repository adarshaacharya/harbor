import { TanStackDevtools } from '@tanstack/react-devtools'
import { hotkeysDevtoolsPlugin } from '@tanstack/react-hotkeys-devtools'
import { pacerDevtoolsPlugin } from '@tanstack/react-pacer-devtools'
import { ReactQueryDevtoolsPanel } from '@tanstack/react-query-devtools'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'

/**
 * One panel for every TanStack library the app uses: cached queries, routes and loaders, debounced and batched
 * work, and keyboard shortcuts. Development only; loaded lazily so builds leave it out.
 */
export default function Devtools() {
  return (
    <TanStackDevtools
      config={{ position: 'bottom-left', hideUntilHover: true }}
      plugins={[
        { name: 'Query', render: <ReactQueryDevtoolsPanel /> },
        { name: 'Router', render: <TanStackRouterDevtoolsPanel /> },
        pacerDevtoolsPlugin(),
        hotkeysDevtoolsPlugin(),
      ]}
    />
  )
}
