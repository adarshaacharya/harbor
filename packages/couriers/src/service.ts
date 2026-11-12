import {
  and,
  courierAccounts,
  type Db,
  decryptSecret,
  eq,
  fulfillOrder,
  getOrder,
  inShop,
  isNotNull,
  isNull,
  lt,
  markDelivered,
  markReturned,
  notifyTeam,
  type OrderActor,
  or,
  orders,
  workspaceSettings,
} from '@omni/db'
import { log } from '@omni/log'
import { COURIER_INFO, COURIERS, type CourierId } from '@omni/shared'
import { type Booking, CourierError, type CourierPlug, courierPlug } from './index.ts'

/** A courier the shop turned on with its keys, as a plug; null when it isn't set up. */
export async function enabledCourier(db: Db, id: string): Promise<CourierPlug | null> {
  if (!(COURIERS as readonly string[]).includes(id)) return null
  const [row] = await db.select().from(courierAccounts).where(eq(courierAccounts.courier, id))
  if (!row?.enabled || !row.credentialsEncrypted) return null
  const creds = JSON.parse(decryptSecret(row.credentialsEncrypted)) as Record<string, string>
  return courierPlug(id as CourierId, creds, row.testMode)
}

/** The couriers the shop can book with now, by name. */
export async function enabledCouriers(db: Db) {
  const rows = await db.select().from(courierAccounts).where(eq(courierAccounts.enabled, true))
  return rows
    .filter((r) => r.credentialsEncrypted && (COURIERS as readonly string[]).includes(r.courier))
    .map((r) => ({ id: r.courier as CourierId, label: COURIER_INFO[r.courier as CourierId].label, test: r.testMode }))
}

export type DeliveryDetails = {
  weightKg?: number
  note?: string
  area?: Booking['area']
  postcode?: string
  state?: string
}

/** What a booking would send for an order, or why it can't be booked; read again right before booking. */
type Ready =
  | { error: string }
  | { error?: undefined; order: NonNullable<Awaited<ReturnType<typeof getOrder>>>; booking: Booking }

export async function deliveryFor(db: Db, orderId: string): Promise<Ready> {
  const order = await getOrder(db, orderId)
  if (!order) return { error: 'No such order' }
  if (order.status !== 'confirmed') {
    return {
      error:
        order.status === 'fulfilled'
          ? `Order #${order.number} is already sent${order.trackingNumber ? ` (${order.courier} ${order.trackingNumber})` : ''}`
          : `Order #${order.number} needs to be confirmed first`,
    }
  }
  const phone = order.phone ?? order.contact.phone
  if (!phone) return { error: `Order #${order.number} has no phone number for the courier` }
  if (!order.address) return { error: `Order #${order.number} has no delivery address` }
  const [shop] = await db.select({ country: workspaceSettings.country }).from(workspaceSettings)
  // Cash the courier collects: what's still owed on a cash-on-delivery order, nothing on a paid one.
  const owed = Math.max(0, order.total - order.amountPaid)
  const cashToCollect = order.paysOnDelivery === false ? 0 : owed
  return {
    order,
    booking: {
      reference: String(order.number),
      name: order.customerName ?? order.contact.name ?? 'Customer',
      phone,
      address: order.address,
      city: order.city,
      country: shop?.country ?? null,
      cashToCollect,
      weightKg: 1,
      items: order.lines.reduce((n, l) => n + l.quantity, 0),
      description: order.lines.map((l) => `${l.quantity}× ${l.productName}`).join(', '),
      value: order.total,
    } satisfies Booking,
  }
}

/**
 * Books a confirmed order with a courier, once: the order is marked sent with the courier's tracking number, so
 * "where is my order?" works straight away. Details come from the order, never from a chat message.
 */
export async function bookDelivery(
  db: Db,
  orderId: string,
  courierId: string,
  details: DeliveryDetails,
  actor: OrderActor,
) {
  const plug = await enabledCourier(db, courierId)
  if (!plug) throw new CourierError('That courier isn’t set up: add its keys in Settings → Connectors.')
  const ready = await deliveryFor(db, orderId)
  if (ready.error !== undefined) throw new CourierError(ready.error)
  const booked = await plug.book({
    ...ready.booking,
    ...(details.weightKg ? { weightKg: details.weightKg } : {}),
    ...(details.note ? { note: details.note } : {}),
    ...(details.area ? { area: details.area } : {}),
    ...(details.postcode ? { postcode: details.postcode } : {}),
    ...(details.state ? { state: details.state } : {}),
  })
  const label = COURIER_INFO[plug.id].label
  await fulfillOrder(db, orderId, actor, { courier: label, trackingNumber: booked.trackingNumber })
  await db
    .update(orders)
    .set({ courierPlug: plug.id, courierStatus: booked.status, courierCheckedAt: new Date() })
    .where(eq(orders.id, orderId))
  return { ...booked, courier: label, orderNumber: ready.order.number }
}

const CHECK_EVERY_MS = 3 * 60 * 60 * 1000

/**
 * Asks each courier where its booked parcels are, a few hours apart: a delivered one is marked delivered (the
 * customer got it), a returned one is marked returned and tells the team. One courier failing doesn't stop the others.
 */
export async function trackDeliveries(db: Db, now = new Date()) {
  const due = await db
    .select({ id: orders.id, number: orders.number, plug: orders.courierPlug, tracking: orders.trackingNumber })
    .from(orders)
    .where(
      and(
        isNotNull(orders.courierPlug),
        isNotNull(orders.trackingNumber),
        eq(orders.status, 'fulfilled'),
        isNull(orders.deliveredAt),
        isNull(orders.returnedAt),
        or(isNull(orders.courierCheckedAt), lt(orders.courierCheckedAt, new Date(now.getTime() - CHECK_EVERY_MS))),
      ),
    )
    .limit(200)
  const plugs = new Map<string, CourierPlug | null>()
  const result = { checked: 0, delivered: 0, returned: 0, failed: 0 }
  for (const order of due) {
    if (!order.plug || !order.tracking) continue
    if (!plugs.has(order.plug)) plugs.set(order.plug, await enabledCourier(db, order.plug))
    const plug = plugs.get(order.plug)
    if (!plug) continue
    try {
      const { status, stage } = await plug.track(order.tracking)
      result.checked++
      await db.update(orders).set({ courierStatus: status, courierCheckedAt: now }).where(eq(orders.id, order.id))
      const courier = COURIER_INFO[plug.id].label
      if (stage === 'delivered') {
        await markDelivered(db, order.id, { ai: true, name: courier }, `${courier}: ${status}`)
        result.delivered++
      } else if (stage === 'returned' || stage === 'cancelled') {
        await markReturned(db, order.id, { ai: true, name: courier }, `${courier}: ${status}`)
        await notifyTeam(db, {
          kind: 'order',
          orderId: order.id,
          actorType: 'system',
          body: `Order #${order.number}: ${courier} says ${status}`,
        })
        result.returned++
      }
    } catch {
      result.failed++
      await db.update(orders).set({ courierCheckedAt: now }).where(eq(orders.id, order.id))
    }
  }
  return result
}

/** Every shop with parcels still out, each in its own shop; run by the worker every hour. */
export async function trackAllDeliveries(db: Db) {
  const shops = await db
    .selectDistinct({ shopId: orders.shopId })
    .from(orders)
    .where(
      and(
        isNotNull(orders.courierPlug),
        eq(orders.status, 'fulfilled'),
        isNull(orders.deliveredAt),
        isNull(orders.returnedAt),
      ),
    )
  for (const { shopId } of shops) {
    await inShop(shopId, () => trackDeliveries(db)).catch((err) =>
      log.warn('[couriers] tracking failed:', err instanceof Error ? err.message : err),
    )
  }
}
