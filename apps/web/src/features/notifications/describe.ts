import { aiKeyProblem, type NotificationItem } from '@harbor/shared'

export { describeNotification } from '@harbor/shared'

/** Where clicking a bell item goes. */
export function notificationTarget(n: NotificationItem) {
  if (n.kind === 'order' && n.order)
    return { to: '/orders', search: { status: 'pending', order: n.order.number } } as const
  if (n.kind === 'payment' && n.order) return { to: '/orders', search: { order: n.order.number } } as const
  // A run that failed on the AI key opens where the key is fixed, like the AI-failing alert.
  if (aiKeyProblem(n)) return { to: '/settings/ai-model' } as const
  if (n.kind === 'routine')
    return n.routineId
      ? ({ to: '/routines/$routineId', params: { routineId: n.routineId } } as const)
      : ({ to: '/routines' } as const)
  if (n.kind === 'usage') return { to: '/settings/ai-model', search: { tab: 'usage' } } as const
  if (n.kind === 'setup') return { to: '/settings' } as const
  if (n.kind === 'post') return { to: '/posts' } as const
  if (n.kind === 'trends') return { to: '/products/trends', search: { report: n.taskId ?? undefined } } as const
  if (n.kind === 'target') return { to: '/targets' } as const
  if (n.kind === 'job' && n.taskId) return { to: '/tasks', search: { task: `job:${n.taskId}` } } as const
  if (n.kind === 'job' && n.chatId) return { to: '/assistant/$chatId', params: { chatId: n.chatId } } as const
  // A held reply opens in its chat; anything else held opens on its own approve screen.
  if (n.kind === 'approval' && !n.conversation && n.approvalId)
    return { to: '/approve/$approvalId', params: { approvalId: n.approvalId } } as const
  if (n.conversation) return { to: '/inbox/$conversationId', params: { conversationId: n.conversation.id } } as const
  return { to: '/inbox' } as const
}
