import type { NotificationItem } from '@harbor/shared'

export { describeNotification } from '@harbor/shared'

/** Where clicking a bell item goes. */
export function notificationTarget(n: NotificationItem) {
  if (n.kind === 'order' && n.order)
    return { to: '/orders', search: { status: 'pending', order: n.order.number } } as const
  if (n.kind === 'payment' && n.order) return { to: '/orders', search: { order: n.order.number } } as const
  if (n.kind === 'routine')
    return n.routineId
      ? ({ to: '/routines/$routineId', params: { routineId: n.routineId } } as const)
      : ({ to: '/routines' } as const)
  if (n.kind === 'usage') return { to: '/settings/ai-model', search: { tab: 'usage' } } as const
  if (n.kind === 'post') return { to: '/posts' } as const
  if (n.kind === 'trends') return { to: '/products/trends', search: { report: n.taskId ?? undefined } } as const
  if (n.conversation) return { to: '/inbox/$conversationId', params: { conversationId: n.conversation.id } } as const
  return { to: '/inbox' } as const
}
