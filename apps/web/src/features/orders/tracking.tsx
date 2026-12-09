import type { OrderView } from '@harbor/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Printer } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAbility } from '@/hooks/use-ability'
import { setOrderTracking } from '@/lib/api'

const isLink = (v: string) => /^https?:\/\/\S+$/.test(v.trim())

/**
 * How a shipped order is tracked: courier, number and a link to the courier's page, with a small editor for
 * adding them later (couriers often send the number after pickup). Works with any courier anywhere.
 */
export function TrackingLine({ order }: { order: OrderView }) {
  const canEdit = useAbility().can('update', 'Order')
  const has = Boolean(order.courier || order.trackingNumber || order.trackingUrl)
  if (!has && (order.status !== 'fulfilled' || !canEdit)) return null
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {has ? (
        <>
          {[order.courier, order.trackingNumber].filter(Boolean).join(' · ') || 'Tracking'}
          {order.trackingUrl && (
            <a
              href={order.trackingUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 text-primary hover:underline"
            >
              Track
              <ExternalLink className="size-3" />
            </a>
          )}
          {order.labelUrl && (
            <a
              href={order.labelUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 text-primary hover:underline"
            >
              <Printer className="size-3" />
              Print label
            </a>
          )}
        </>
      ) : (
        <span className="text-muted-foreground">No tracking yet</span>
      )}
      {canEdit && <TrackingEditor order={order} label={has ? 'Edit' : 'Add tracking'} />}
    </span>
  )
}

function TrackingEditor({ order, label }: { order: OrderView; label: string }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [courier, setCourier] = useState(order.courier ?? '')
  const [number, setNumber] = useState(order.trackingNumber ?? '')
  const [link, setLink] = useState(order.trackingUrl ?? '')
  const save = useMutation({
    mutationFn: () =>
      setOrderTracking(order.id, {
        courier: courier.trim() || undefined,
        trackingNumber: number.trim() || undefined,
        trackingUrl: link.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Tracking saved · the AI shares it when asked')
      void queryClient.invalidateQueries({ queryKey: ['orders'] })
      setOpen(false)
    },
    onError: (err) => toast.error(err.message),
  })
  const badLink = Boolean(link.trim()) && !isLink(link)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" className="h-6 text-xs">
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-2.5 text-[13px]">
        <Input placeholder="Courier, e.g. DHL" value={courier} onChange={(e) => setCourier(e.target.value)} />
        <Input placeholder="Tracking number" value={number} onChange={(e) => setNumber(e.target.value)} />
        <Input
          placeholder="Tracking link (https://…)"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          aria-invalid={badLink}
        />
        {badLink && <span className="text-xs text-destructive">Paste the courier’s tracking link (https://…)</span>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button size="sm" disabled={badLink || save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
