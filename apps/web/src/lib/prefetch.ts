import type { FetchInfiniteQueryOptions, FetchQueryOptions, QueryClient } from '@tanstack/react-query'

// Each page's queries have their own data and key types; any one of them can be prefetched.
// biome-ignore lint/suspicious/noExplicitAny: options of differing query types in one list
type Single = FetchQueryOptions<any, any, any, any>
// biome-ignore lint/suspicious/noExplicitAny: options of differing query types in one list
type Paged = FetchInfiniteQueryOptions<any, any, any, any, any>
type Prefetchable = Single | Paged

/** A list that loads more as it scrolls; its first page param may itself be undefined, so the key is what counts. */
const isPaged = (query: Prefetchable): query is Paged => 'initialPageParam' in query

/**
 * Starts loading what a page shows, from its route loader, without holding the page up: hovering a link is enough.
 * Data fetched in the last few seconds (the client's `staleTime`) isn't fetched again.
 */
export function prefetch(queryClient: QueryClient, ...queries: Prefetchable[]) {
  for (const query of queries) {
    // A list that loads more as it scrolls is prefetched as its first page.
    if (isPaged(query)) void queryClient.prefetchInfiniteQuery(query)
    else void queryClient.prefetchQuery(query)
  }
}

/** Whether the URL carries a table's own page, sort or filters beyond the route's `known` keys. */
export const hasTableParams = (search: object, known: string[]) => Object.keys(search).some((k) => !known.includes(k))
