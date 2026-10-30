import type { OrderView } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import { invalidateConversations, markOrderPaid, sendPaymentLink } from '@/lib/api'
import { orderCustomer, paymentInfo } from './order-utils'

/**
 * How the order is paid and what's still due, with "Mark paid" and "Send payment details". The same line on the
 * order page and in the chat's side panel, so a customer saying "I paid" can be handled from the chat.
 */
export function PaymentLine({ order }: { order: OrderView }) {
  const queryClient = useQueryClient()
  const canUpdate = useAbility().can('update', 'Order')
  const pay = paymentInfo(order)
  const open = !pay.paid && order.status !== 'cancelled' && canUpdate
  const markPaid = useMutation({
    mutationFn: () => markOrderPaid(order.id),
    onSuccess: () => {
      toast.success(`#${order.number} marked paid`)
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      invalidateConversations(queryClient)
    },
    onError: (err) => toast.error(err.message),
  })
  const payLink = useMutation({
    mutationFn: () => sendPaymentLink(order.id),
    onSuccess: (r) => {
      if (r.sent) toast.success(`Payment details sent to ${orderCustomer(order).split(' ')[0]}`)
      else if (r.url) {
        void navigator.clipboard.writeText(r.url)
        toast.success('No chat for this order, so the link was copied')
      } else toast.error('No chat for this order to send them to')
      invalidateConversations(queryClient)
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <span className="flex flex-wrap items-center gap-x-1.5">
      {pay.label} ·
      <span
        className={
          pay.paid
            ? 'font-medium text-success-foreground'
            : pay.partial
              ? 'font-medium text-foreground'
              : 'text-muted-foreground'
        }
      >
        {pay.paid && <Check className="me-0.5 inline size-3" />}
        {pay.note}
      </span>
      {open && (
        <span className="flex basis-full flex-wrap gap-1 pt-1">
          <Button
            size="xs"
            variant="outline"
            className="h-6 text-xs"
            disabled={markPaid.isPending}
            onClick={() => markPaid.mutate()}
          >
            {pay.partial ? 'Collected the rest' : 'Mark paid'}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            className="h-6 text-xs"
            disabled={payLink.isPending}
            onClick={() => payLink.mutate()}
          >
            Send payment details
          </Button>
        </span>
      )}
    </span>
  )
}
