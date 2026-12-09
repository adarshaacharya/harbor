import { artifactNeedsOrder, artifactNeedsProducts } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { artifactsQuery, contactOrdersQuery, sendArtifact } from '@/lib/api'
import { cn } from '@/lib/utils'
import { PickProducts } from './pick-products'

/**
 * A teammate sends one of the shop's artifacts into a website chat (helping with a return, say): the customer taps
 * through it there. Only the ones that are on; one that works on an order asks which of this customer's orders, one
 * that compares asks which products.
 */
export function SendArtifactDialog({
  open,
  onOpenChange,
  conversationId,
  contactId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conversationId: string
  contactId: string
}) {
  const queryClient = useQueryClient()
  const { data } = useQuery({ ...artifactsQuery, enabled: open })
  const { data: orders = [] } = useQuery({ ...contactOrdersQuery(contactId), enabled: open })
  const ready = (data?.artifacts ?? []).filter((a) => a.enabled && a.definition?.channels.includes('web'))
  const [picked, setPicked] = useState<string | null>(null)
  const [order, setOrder] = useState<number | null>(null)
  const [products, setProducts] = useState<string[]>([])
  const artifact = ready.find((a) => a.id === picked)
  const needsOrder = artifact?.definition ? artifactNeedsOrder(artifact.definition) : false
  const needsProducts = artifact?.definition ? artifactNeedsProducts(artifact.definition) : false
  const send = useMutation({
    mutationFn: () =>
      sendArtifact(picked ?? '', {
        conversationId,
        orderNumber: order ?? undefined,
        productIds: needsProducts ? products : undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['messages', conversationId] })
      toast.success('Card sent')
      onOpenChange(false)
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="text-[13px] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Send a card</DialogTitle>
          <DialogDescription>The customer taps through it in the chat.</DialogDescription>
        </DialogHeader>
        {ready.length ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col rounded-[10px] border">
              {ready.map((a) => (
                <label
                  key={a.id}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 border-t px-3 py-2 first:border-t-0',
                    picked === a.id ? 'bg-accent' : 'hover:bg-accent/50',
                  )}
                >
                  <input type="radio" name="send-artifact" checked={picked === a.id} onChange={() => setPicked(a.id)} />
                  <span className="text-foreground">{a.name}</span>
                </label>
              ))}
            </div>
            {needsOrder && (
              <select
                aria-label="Their order"
                className="h-8 rounded-md border bg-background px-2"
                value={order ?? ''}
                onChange={(e) => setOrder(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Pick their order</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.number}>
                    #{o.number} · {o.status}
                  </option>
                ))}
              </select>
            )}
            {needsProducts && <PickProducts value={products} onChange={setProducts} />}
          </div>
        ) : (
          <p className="text-muted-foreground">No cards are on yet. Turn one on in Agents › Artifacts.</p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!picked || (needsOrder && !order) || (needsProducts && products.length < 2) || send.isPending}
            onClick={() => send.mutate()}
          >
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
