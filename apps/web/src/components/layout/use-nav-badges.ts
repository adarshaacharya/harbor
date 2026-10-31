import { useQuery } from '@tanstack/react-query'
import { agentsQuery, conversationCountsQuery, orderCountsQuery } from '@/lib/api'

/** Unread conversations next to Inbox, orders waiting for approval next to Orders. */
export function useNavBadges(): Record<string, number> {
  const { data: orderCounts } = useQuery(orderCountsQuery)
  const { data: conversationCounts } = useQuery(conversationCountsQuery('active'))
  return {
    '/inbox': conversationCounts?.unread ?? 0,
    '/orders': orderCounts?.pending ?? 0,
  }
}

/** Nav items with something happening right now: a live dot next to Agents while an agent is working. */
export function useNavLive(): Record<string, boolean> {
  const { data: agents } = useQuery({ ...agentsQuery, refetchInterval: 30_000 })
  return { '/agents': Boolean(agents?.some((a) => a.working && !a.paused)) }
}
