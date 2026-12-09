import type { OrderView } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { addDays, format, nextFriday } from 'date-fns'
import { CalendarClock, Check } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAbility } from '@/hooks/use-ability'
import { invalidateConversations, markOrderPaid, sendPaymentLink, setOrderPayBy } from '@/lib/api'
import { cn } from '@/lib/utils'
import { orderCustomer, paymentInfo } from './order-utils'

/**
 * How the order is paid and what's still due, with "Mark paid" and "Send payment details". The same line on the
 * order page and in the chat's side panel, so a customer saying "I paid" can be handled from the chat.
 */
export function PaymentLine({ order }: { order: OrderView }) {
  const queryClient = useQueryClient()
  const canUpdate = useAbility().can('update', 'Order')
  const pay = paymentInfo(order)
  const open = !pay.paid && !pay.closed && canUpdate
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
          <PayBy order={order} />
        </span>
      )}
      {!open && !pay.paid && order.payBy && (
        <span className="basis-full text-xs text-muted-foreground">{dueText(order.payBy)}</span>
      )}
    </span>
  )
}

const day = (iso: string) => new Date(`${iso}T00:00`)
const isPast = (iso: string) => day(iso) < new Date(new Date().toDateString())
/** Khatabook's quick picks: next week, this Friday (payday for many), next month. */
function presets() {
  const today = new Date(new Date().toDateString())
  return [
    { label: 'In 7 days', day: addDays(today, 7) },
    { label: 'This Friday', day: nextFriday(today) },
    { label: 'In 30 days', day: addDays(today, 30) },
  ]
}
const dueText = (iso: string) => `${isPast(iso) ? 'Was due' : 'Pay by'} ${format(day(iso), 'd MMM')}`

/**
 * Sold on credit (a khata): the day the customer said they'd pay by. Past it and unpaid, the order shows as late here
 * and under Money → To collect.
 */
function PayBy({ order }: { order: OrderView }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const save = useMutation({
    mutationFn: (payBy: string | null) => setOrderPayBy(order.id, payBy),
    onSuccess: (_, payBy) => {
      setOpen(false)
      toast.success(payBy ? `Pay by ${format(day(payBy), 'd MMM')}` : 'Pay-by day removed')
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      invalidateConversations(queryClient)
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="xs"
          variant="ghost"
          className={cn('h-6 text-xs', order.payBy && isPast(order.payBy) && 'text-warning-foreground')}
        >
          <CalendarClock data-icon="inline-start" />
          {order.payBy ? dueText(order.payBy) : 'Pay by…'}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <fieldset className="m-0 flex flex-col border-0 border-b p-1" aria-label="Quick picks">
          {presets().map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => save.mutate(format(p.day, 'yyyy-MM-dd'))}
              className="flex justify-between gap-6 rounded-md px-2 py-1.5 text-start text-[13px] hover:bg-accent"
            >
              {p.label}
              <span className="text-muted-foreground">{format(p.day, 'EEE d MMM')}</span>
            </button>
          ))}
        </fieldset>
        <Calendar
          disabled={{ before: new Date() }}
          mode="single"
          selected={order.payBy ? day(order.payBy) : undefined}
          onSelect={(d) => d && save.mutate(format(d, 'yyyy-MM-dd'))}
        />
        {order.payBy && (
          <div className="border-t p-2">
            <Button size="sm" variant="ghost" className="w-full" onClick={() => save.mutate(null)}>
              No pay-by day
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
