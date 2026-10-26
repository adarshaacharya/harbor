import { useQuery } from '@tanstack/react-query'
import { conversationCountsQuery, orderCountsQuery } from '@/lib/api'

/** Unread conversations next to Inbox, orders waiting for approval next to Orders. */
export function useNavBadges(): Record<string, number> {
  const { data: orderCounts } = useQuery(orderCountsQuery)
  const { data: conversationCounts } = useQuery(conversationCountsQuery('active'))
  return {
    '/inbox': conversationCounts?.unread ?? 0,
    '/orders': orderCounts?.pending ?? 0,
  }
}
