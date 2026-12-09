import type { TodayItem } from '@harbor/shared'
import { approvePost, decideApproval, updateOrderStatus } from '@/lib/api'

/**
 * Does a Today item's one button: approves the ask (with the chosen answer for a question), confirms the order, or
 * approves the post. Returns what to tell the teammate. Opening a page isn't an action, so it says nothing.
 */
export async function runTodayAction(item: TodayItem, answer?: string): Promise<string> {
  const a = item.action
  switch (a.do) {
    case 'approve':
      return (await decideApproval(a.askId, true)).done
    case 'answer':
      return (await decideApproval(a.askId, true, answer)).done
    case 'confirm_order':
      await updateOrderStatus(a.orderId, 'confirm', {})
      return 'Order confirmed'
    case 'approve_post':
      await approvePost(a.postId)
      return 'Post approved'
    case 'open':
      return ''
  }
}
