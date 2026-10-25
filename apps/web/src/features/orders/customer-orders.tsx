import { useQuery } from '@tanstack/react-query'
import { ShoppingBag } from 'lucide-react'
import { contactOrdersQuery } from '@/lib/api'
import { OrderCard } from './order-card'

/** A customer's orders in the inbox side panel; pending ones can be approved without leaving the chat. */
export function CustomerOrders({ contactId }: { contactId: string }) {
  const { data: orders = [] } = useQuery(contactOrdersQuery(contactId))

  return (
    <section className="flex flex-col gap-3 p-4" aria-labelledby="customer-orders">
      <h3 id="customer-orders" className="flex items-center gap-1.5 text-[13px] font-semibold">
        <ShoppingBag className="size-3.5 text-muted-foreground" />
        Orders
        {orders.length > 0 && <span className="font-normal text-faint-foreground">{orders.length}</span>}
      </h3>
      {orders.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          No orders yet. The AI adds them here when the customer buys.
        </p>
      ) : (
        orders.map((order) => <OrderCard key={order.id} order={order} />)
      )}
    </section>
  )
}
