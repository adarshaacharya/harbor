import type { OrderView } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { markOrderDelivered, markOrderReturned } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * How a sent order ended: it arrived, or it came back undelivered. Couriers with tracking set this themselves; these
 * buttons are for the ones without.
 */
export function DeliveryOutcome({ order, phone = false }: { order: OrderView; phone?: boolean }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const done = (text: string) => {
    toast.success(text)
    void queryClient.invalidateQueries({ queryKey: ['orders'] })
    setOpen(false)
  }
  const delivered = useMutation({
    mutationFn: () => markOrderDelivered(order.id),
    onSuccess: () => done(`Order #${order.number} delivered`),
    onError: (err) => toast.error(err.message),
  })
  const returned = useMutation({
    mutationFn: () => markOrderReturned(order.id, { reason: reason.trim() || undefined }),
    onSuccess: () => done(`Order #${order.number} came back`),
    onError: (err) => toast.error(err.message),
  })

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className={cn(phone && 'h-11.5 flex-1')}>
            <Undo2 data-icon="inline-start" />
            Came back
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-80 flex-col gap-2.5 text-[13px]">
          <Input
            autoFocus
            placeholder="Why? e.g. Refused, not reachable"
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && returned.mutate()}
          />
          <Button size="sm" className="self-end" disabled={returned.isPending} onClick={() => returned.mutate()}>
            Mark came back
          </Button>
        </PopoverContent>
      </Popover>
      <Button
        className={cn(phone && 'h-11.5 flex-1')}
        disabled={delivered.isPending}
        onClick={() => delivered.mutate()}
      >
        <Check data-icon="inline-start" />
        Delivered
      </Button>
    </>
  )
}
