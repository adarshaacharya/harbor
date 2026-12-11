import type { ConversationFilters, ConversationListItem, MessageItem } from '@harbor/shared'
import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query'
import { conversationsByIds, messagesByIds, type Page } from './api'

/**
 * Live changes patch the rows they touched into the cached lists instead of refetching whole lists. The server
 * decides each row's place: a chat is fetched with each open list's own filters, and one it leaves out is taken out
 * of that list. Anything this can't patch safely is marked stale and refetched the usual way.
 */

type Pages<T> = InfiniteData<Page<T>, string | undefined>

/** Most ids one request asks for; past it, the list is refetched. */
const MAX_IDS = 50

// The inbox sorts newest message first, then by id, as the server does. A chat with no message yet sorts last
// here (the server places it by when it started); a refetch puts it right.
const recency = (c: ConversationListItem) => c.lastMessageAt ?? ''
const comesBefore = (a: ConversationListItem, b: ConversationListItem) =>
  recency(a) > recency(b) || (recency(a) === recency(b) && a.id > b.id)

/**
 * The list with `rows` in their places and `touched` chats the server left out removed; null when a page's cursor
 * was one of the touched chats (it may have moved, so the pages after it need refetching).
 */
function placeChats(data: Pages<ConversationListItem>, rows: ConversationListItem[], touched: Set<string>) {
  if (data.pages.some((p) => p.next && touched.has(p.next))) return null
  const pages = data.pages.map((p) => ({ ...p, items: p.items.filter((c) => !touched.has(c.id)) }))
  for (const row of rows) {
    const page = pages.find((p) => p.items.some((c) => comesBefore(row, c)))
    if (page)
      page.items.splice(
        page.items.findIndex((c) => comesBefore(row, c)),
        0,
        row,
      )
    // Older than everything loaded: it belongs at the end only when there are no more pages to load.
    else if (!pages.at(-1)?.next) pages.at(-1)?.items.push(row)
  }
  return { ...data, pages }
}

const markStale = (queryClient: QueryClient, queryKey: QueryKey) =>
  void queryClient.invalidateQueries({ queryKey, exact: true })

/** The inbox lists, the open chat's header and the tab counts, after these chats changed. */
export async function refreshChats(queryClient: QueryClient, changed: Iterable<string>) {
  const ids = [...new Set(changed)]
  if (ids.length === 0) return
  void queryClient.invalidateQueries({ queryKey: ['conversation-counts'] })
  const tooMany = ids.length > MAX_IDS
  const lists = queryClient.getQueryCache().findAll({ queryKey: ['conversation-list'] })
  const headers = ids.filter((id) => queryClient.getQueryData(['conversation', id]))

  await Promise.all([
    ...lists.map(async (query) => {
      // Lists nobody is looking at just refetch when they're next shown.
      if (tooMany || !query.getObserversCount() || !query.state.data) {
        return void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: 'none' })
      }
      try {
        const rows = await conversationsByIds(query.queryKey[1] as ConversationFilters, ids)
        const data = query.state.data as Pages<ConversationListItem>
        const placed = placeChats(data, rows, new Set(ids))
        if (placed) queryClient.setQueryData(query.queryKey, placed)
        else markStale(queryClient, query.queryKey)
      } catch {
        markStale(queryClient, query.queryKey)
      }
    }),
    (async () => {
      if (headers.length === 0) return
      if (tooMany) return void queryClient.invalidateQueries({ queryKey: ['conversation'] })
      try {
        const rows = await conversationsByIds({ status: 'all' }, headers)
        for (const row of rows) queryClient.setQueryData(['conversation', row.id], row)
      } catch {
        for (const id of headers) markStale(queryClient, ['conversation', id])
      }
    })(),
  ])
}

/** A chat's cached thread with these messages patched in, as the server shows them now. */
export async function refreshMessages(queryClient: QueryClient, conversationId: string, changed: Iterable<string>) {
  const queryKey = ['messages', conversationId]
  const ids = [...new Set(changed)]
  if (ids.length === 0 || !queryClient.getQueryData(queryKey)) return
  if (ids.length > MAX_IDS) return markStale(queryClient, queryKey)
  try {
    const rows = await messagesByIds(conversationId, ids)
    queryClient.setQueryData<Pages<MessageItem>>(queryKey, (data) => data && placeMessages(data, rows, new Set(ids)))
  } catch {
    markStale(queryClient, queryKey)
  }
}

/**
 * Messages put back where they were, or new ones added to the newest page in time order; a touched message the
 * server left out (an empty artifact step) is removed. One older than the newest page belongs to a page not changed
 * here, so it waits for a refetch.
 */
function placeMessages(data: Pages<MessageItem>, rows: MessageItem[], touched: Set<string>) {
  const byId = new Map(rows.map((m) => [m.id, m]))
  const pages = data.pages.map((p) => ({
    ...p,
    items: p.items.flatMap((m) => {
      if (!touched.has(m.id)) return [m]
      const row = byId.get(m.id)
      byId.delete(m.id)
      return row ? [row] : []
    }),
  }))
  const newest = pages[0]
  if (!newest) return data
  for (const row of byId.values()) {
    const oldest = newest.items[0]
    if (oldest && row.createdAt < oldest.createdAt && newest.next) continue
    const at = newest.items.findIndex((m) => m.createdAt > row.createdAt)
    if (at === -1) newest.items.push(row)
    else newest.items.splice(at, 0, row)
  }
  return { ...data, pages }
}

/** Adds a message to a chat's newest page now, before the server has it. */
export function addMessage(queryClient: QueryClient, conversationId: string, message: MessageItem) {
  queryClient.setQueryData<Pages<MessageItem>>(['messages', conversationId], (data) =>
    data ? { ...data, pages: data.pages.map((p, i) => (i === 0 ? { ...p, items: [...p.items, message] } : p)) } : data,
  )
}

/** Takes messages out of a chat's cached thread; with `as`, gives the first one a new id instead. */
export function replaceMessage(queryClient: QueryClient, conversationId: string, id: string, as?: string) {
  queryClient.setQueryData<Pages<MessageItem>>(['messages', conversationId], (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((p) => ({
            ...p,
            items: p.items.flatMap((m) => (m.id !== id ? [m] : as ? [{ ...m, id: as }] : [])),
          })),
        }
      : data,
  )
}

/**
 * Shows a change to a chat everywhere it's cached (the inbox lists and its header) before the server confirms it.
 * Returns how to put everything back if the server says no.
 */
export async function patchChat(
  queryClient: QueryClient,
  conversationId: string,
  patch: Partial<ConversationListItem>,
) {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: ['conversation-list'] }),
    queryClient.cancelQueries({ queryKey: ['conversation', conversationId] }),
  ])
  const lists = queryClient.getQueriesData<Pages<ConversationListItem>>({ queryKey: ['conversation-list'] })
  const header = queryClient.getQueryData<ConversationListItem>(['conversation', conversationId])
  const change = (c: ConversationListItem) => (c.id === conversationId ? { ...c, ...patch } : c)
  queryClient.setQueriesData<Pages<ConversationListItem>>({ queryKey: ['conversation-list'] }, (data) =>
    data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map(change) })) } : data,
  )
  if (header) queryClient.setQueryData(['conversation', conversationId], change(header))
  return () => {
    for (const [queryKey, data] of lists) queryClient.setQueryData(queryKey, data)
    if (header) queryClient.setQueryData(['conversation', conversationId], header)
  }
}
