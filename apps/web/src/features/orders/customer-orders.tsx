import { useQuery } from '@tanstack/react-query'
import { Plus, ShoppingBag } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import { contactOrdersQuery } from '@/lib/api'
import { NewOrderDialog } from './new-order'
import { OrderCard } from './order-card'

/**
 * A customer's orders in the inbox side panel; pending ones can be approved without leaving the chat,
 * and teammates can take a new order. Orders made from a chat are linked to it.
 */
export function CustomerOrders({
  contactId,
  conversationId = null,
}: {
  contactId: string
  conversationId?: string | null
}) {
  const { data: orders = [] } = useQuery(contactOrdersQuery(contactId))
  const canCreate = useAbility().can('create', 'Order')
  const [creating, setCreating] = useState(false)
  const pending = conversationId
    ? orders.find((o) => o.status === 'pending' && o.conversationId === conversationId)
    : undefined

  return (
    <section className="flex flex-col gap-3 p-4" aria-labelledby="customer-orders">
      <div className="flex items-center justify-between gap-2">
        <h3 id="customer-orders" className="flex items-center gap-1.5 text-[13px] font-semibold">
          <ShoppingBag className="size-3.5 text-muted-foreground" />
          Orders
          {orders.length > 0 && <span className="font-normal text-faint-foreground">{orders.length}</span>}
        </h3>
        {canCreate && (
          <Button size="xs" variant="ghost" onClick={() => setCreating(true)} className="-me-1.5 text-muted-foreground">
            <Plus data-icon="inline-start" />
            New order
          </Button>
        )}
      </div>
      {orders.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No orders yet. The AI adds them here when the customer buys, or take one yourself.
        </p>
      ) : (
        orders.map((order) => <OrderCard key={order.id} order={order} />)
      )}
      {canCreate && (
        <NewOrderDialog
          contactId={contactId}
          conversationId={conversationId}
          pendingNumber={pending?.number}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </section>
  )
}
