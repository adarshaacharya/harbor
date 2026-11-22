import { formatMoney, type PurchaseOrderStatus, type PurchaseOrderView } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Copy } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { PaySupplierDialog } from '@/features/money/expenses'
import { useAbility } from '@/hooks/use-ability'
import { movePurchaseOrder, purchaseOrdersQuery, workspaceQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const STATUS: Record<PurchaseOrderStatus, { label: string; className: string }> = {
  draft: { label: 'Waiting for you', className: 'bg-ai-soft text-ai' },
  ordered: { label: 'Ordered', className: 'bg-muted text-foreground' },
  received: { label: 'Received', className: 'bg-success/10 text-success' },
  cancelled: { label: 'Cancelled', className: 'bg-muted text-muted-foreground' },
}

/** How long an order stays on the page once it's done. */
const DONE_SHOWN = 5

/**
 * Orders to suppliers (Prediko's purchase orders): drafts the stock agent made wait for the owner to approve, the
 * message is theirs to send, and marking one received adds the goods to stock. Payments to the supplier are recorded
 * against the order, so the Money page knows what's still owed.
 */
export function PurchaseOrders() {
  const { data: orders = [] } = useQuery(purchaseOrdersQuery)
  const open = orders.filter((o) => o.status === 'draft' || o.status === 'ordered')
  const done = orders.filter((o) => o.status === 'received' || o.status === 'cancelled').slice(0, DONE_SHOWN)
  if (!orders.length) return null
  return (
    <section aria-label="Orders to suppliers" className="flex flex-col gap-2">
      <h2 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Orders to suppliers</h2>
      <ul className="flex flex-col gap-2">
        {[...open, ...done].map((o) => (
          <OrderCard key={o.id} order={o} />
        ))}
      </ul>
    </section>
  )
}

function OrderCard({ order: o }: { order: PurchaseOrderView }) {
  const queryClient = useQueryClient()
  const ability = useAbility()
  const canEdit = ability.can('update', 'Product')
  const { data: workspace } = useQuery(workspaceQuery)
  const [paying, setPaying] = useState(false)
  const money = (n: number) => (workspace ? formatMoney(n, workspace.currency) : String(n))
  const live = o.status === 'ordered' || o.status === 'received'
  const canPay = ability.can('update', 'Workspace') && live && (o.cost === null || o.paid < o.cost)
  const move = useMutation({
    mutationFn: (step: 'place' | 'cancel' | 'receive') => movePurchaseOrder(o.id, step),
    onSuccess: (_, step) => {
      toast.success(
        step === 'place' ? 'Ordered. Send them the message.' : step === 'receive' ? 'Added to stock' : 'Cancelled',
      )
      void queryClient.invalidateQueries({ queryKey: purchaseOrdersQuery.queryKey })
      if (step === 'receive') void queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err) => toast.error(err.message),
  })
  const status = STATUS[o.status]
  const when = o.receivedAt ?? o.orderedAt ?? o.createdAt
  const copy = async () => {
    await navigator.clipboard.writeText(o.message)
    toast.success('Message copied')
  }
  return (
    <li className="flex flex-col gap-2.5 rounded-xl border px-4 py-3 text-[13px]">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{o.supplier.name}</span>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', status.className)}>
          {status.label}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatDistanceToNowStrict(new Date(when), { addSuffix: true })}
        </span>
      </div>
      <ul className="flex flex-col gap-0.5">
        {o.lines.map((l) => (
          <li key={l.variantId} className="flex items-center gap-2">
            <Link
              to="/products/$productId"
              params={{ productId: l.productId }}
              className="min-w-0 flex-1 truncate hover:underline"
            >
              {l.name}
            </Link>
            <span className="text-xs text-muted-foreground tabular-nums">{l.stock} in stock</span>
            <span className="w-16 text-end font-medium tabular-nums">
              {l.received !== null && l.received !== l.quantity ? `${l.received}/${l.quantity}` : `× ${l.quantity}`}
            </span>
          </li>
        ))}
      </ul>
      {o.reason && <p className="text-xs text-muted-foreground">{o.reason}</p>}
      {live && (o.cost !== null || o.paid > 0) && (
        <p className="text-xs text-muted-foreground tabular-nums">
          {[
            o.cost !== null && `Costs ${money(o.cost)}`,
            o.cost !== null && o.paid >= o.cost ? 'Paid' : o.paid > 0 && `${money(o.paid)} paid`,
            o.supplier.paymentTerms,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {o.message && o.status !== 'received' && o.status !== 'cancelled' && (
        <div className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2">
          <p className="min-w-0 flex-1 text-xs whitespace-pre-wrap">{o.message}</p>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Copy the message"
            className="size-6"
            onClick={() => void copy()}
          >
            <Copy />
          </Button>
        </div>
      )}
      {((canEdit && (o.status === 'draft' || o.status === 'ordered')) || canPay) && (
        <div className="flex items-center gap-2">
          {canEdit && o.status === 'draft' && (
            <Button size="sm" disabled={move.isPending} onClick={() => move.mutate('place')}>
              Approve order
            </Button>
          )}
          {canEdit && o.status === 'ordered' && (
            <Button size="sm" disabled={move.isPending} onClick={() => move.mutate('receive')}>
              Mark received
            </Button>
          )}
          {canPay && (
            <Button size="sm" variant="outline" onClick={() => setPaying(true)}>
              Record payment
            </Button>
          )}
          {canEdit && (o.status === 'draft' || o.status === 'ordered') && (
            <Button size="sm" variant="ghost" disabled={move.isPending} onClick={() => move.mutate('cancel')}>
              Cancel
            </Button>
          )}
          {o.supplier.contact && <span className="ms-auto text-xs text-muted-foreground">{o.supplier.contact}</span>}
        </div>
      )}
      <PaySupplierDialog
        payment={
          paying
            ? {
                purchaseOrderId: o.id,
                supplier: o.supplier.name,
                amount: o.cost === null ? null : o.cost - o.paid,
              }
            : undefined
        }
        onClose={() => setPaying(false)}
      />
    </li>
  )
}
