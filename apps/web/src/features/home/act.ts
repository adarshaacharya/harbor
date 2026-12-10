import type { TodayAction } from '@harbor/shared'
import { approvePost, decideApproval, markStoppedFine, setReviewVerdict, updateOrderStatus } from '@/lib/api'

/**
 * Does one button of a "needs you" item: approves the ask (with the chosen answer for a question, or for good with
 * Always allow), confirms the order, approves the post, or clears a stopped reply or flagged chat that looks fine.
 * Returns what to tell the teammate. Opening a page isn't an action, so it says nothing.
 */
export async function runTodayAction(a: TodayAction, answer?: string): Promise<string> {
  switch (a.do) {
    case 'approve':
      return (await decideApproval(a.askId, true)).done
    case 'answer':
      return (await decideApproval(a.askId, true, answer)).done
    case 'always_allow':
      await decideApproval(a.askId, true, undefined, { scope: 'agent', days: 30 })
      return 'Done. It won’t ask for 30 days'
    case 'confirm_order':
      await updateOrderStatus(a.orderId, 'confirm', {})
      return 'Order confirmed'
    case 'approve_post':
      await approvePost(a.postId)
      return 'Post approved'
    case 'looks_fine':
      // A flagged chat's "looks fine" tells the chat review it wasn't a problem, as in the inbox.
      await (a.what === 'stopped' ? markStoppedFine(a.id) : setReviewVerdict(a.id, 'wrong'))
      return ''
    case 'open':
      return ''
  }
}
