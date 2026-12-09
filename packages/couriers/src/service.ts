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
  markAttemptFailed,
  markDelivered,
  markOutForDelivery,
  markReturned,
  ne,
  notifyTeam,
  type OrderActor,
  or,
  orders,
  workspaceSettings,
} from '@harbor/db'
import { log } from '@harbor/log'
import { COURIER_INFO, COURIERS, type CourierId, cashToCollect } from '@harbor/shared'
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
  return {
    order,
    booking: {
      reference: String(order.number),
      name: order.customerName ?? order.contact.name ?? 'Customer',
      phone,
      address: order.address,
      city: order.city,
      country: shop?.country ?? null,
      cashToCollect: cashToCollect(order),
      weightKg: 1,
      items: order.lines.reduce((n, l) => n + l.quantity, 0),
      description: order.lines.map((l) => `${l.quantity}× ${l.productName}`).join(', '),
      value: order.total,
    } satisfies Booking,
  }
}

/**
 * What a courier would charge for an order's parcel, or null when it can't say (no price API, no area yet, or it
 * didn't answer): a price on the booking card and for comparing couriers, never a reason to block a booking.
 */
export async function quoteDelivery(db: Db, orderId: string, courierId: string, details: DeliveryDetails) {
  const plug = await enabledCourier(db, courierId)
  if (!plug?.quote) return null
  const ready = await deliveryFor(db, orderId)
  if (ready.error !== undefined) return null
  try {
    return await plug.quote({
      ...ready.booking,
      ...(details.weightKg ? { weightKg: details.weightKg } : {}),
      ...(details.area ? { area: details.area } : {}),
      ...(details.postcode ? { postcode: details.postcode } : {}),
    })
  } catch {
    return null
  }
}

/** How long a booking may take before it counts as not finished. */
const BOOKING_TAKES_MS = 10 * 60 * 1000
/** What an order's courier status says while a booking didn't finish. */
export const BOOKING_UNFINISHED = 'Booking didn’t finish: check the courier’s portal'

/**
 * Books a confirmed order with a courier, once. The order is claimed before the courier is called, so two bookings
 * at the same time (or a retry) can't send two parcels. A plain refusal frees it to try again; a booking the courier
 * may have taken (it timed out, couldn't be reached) stays claimed and the team is asked to check the courier's
 * portal, since booking again could send a second parcel. `notBooked` frees such an order once someone checked.
 * Details come from the order, never from a chat message.
 */
export async function bookDelivery(
  db: Db,
  orderId: string,
  courierId: string,
  details: DeliveryDetails & { notBooked?: boolean },
  actor: OrderActor,
) {
  const plug = await enabledCourier(db, courierId)
  if (!plug) throw new CourierError('That courier isn’t set up: add its keys in Settings → Connectors.')
  const ready = await deliveryFor(db, orderId)
  if (ready.error !== undefined) throw new CourierError(ready.error)
  const label = COURIER_INFO[plug.id].label
  const free = details.notBooked
    ? lt(orders.courierBookingAt, new Date(Date.now() - BOOKING_TAKES_MS))
    : isNull(orders.courierBookingAt)
  const [claimed] = await db
    .update(orders)
    .set({ courierBookingAt: new Date(), courierPlug: plug.id, courierStatus: null })
    .where(and(eq(orders.id, orderId), eq(orders.status, 'confirmed'), or(isNull(orders.courierBookingAt), free)))
    .returning({ id: orders.id })
  if (!claimed) {
    throw new CourierError(
      `Order #${ready.order.number} is already being booked, or a booking didn’t finish. Check the courier’s portal: if it isn’t there, book again saying it wasn’t booked.`,
    )
  }
  let booked: Awaited<ReturnType<CourierPlug['book']>>
  try {
    booked = await plug.book({
      ...ready.booking,
      ...(details.weightKg ? { weightKg: details.weightKg } : {}),
      ...(details.note ? { note: details.note } : {}),
      ...(details.area ? { area: details.area } : {}),
      ...(details.postcode ? { postcode: details.postcode } : {}),
      ...(details.state ? { state: details.state } : {}),
    })
  } catch (err) {
    if (err instanceof CourierError && err.unsure) {
      await bookingUnfinished(db, orderId, ready.order.number, label)
      throw new CourierError(
        `${label} didn’t answer clearly, so it may have booked order #${ready.order.number}. Check ${label}’s portal before booking again.`,
        true,
      )
    }
    // Plainly refused, or never sent: nothing was booked, so it may be tried again.
    await db.update(orders).set({ courierBookingAt: null, courierPlug: null }).where(eq(orders.id, orderId))
    throw err
  }
  // The tracking number first, so it is kept even if marking the order sent fails.
  await db
    .update(orders)
    .set({
      trackingNumber: booked.trackingNumber,
      courierStatus: booked.status,
      courierCheckedAt: new Date(),
      // Only a web link: it's opened from the order and the packing page.
      courierLabelUrl: booked.labelUrl?.startsWith('https://') ? booked.labelUrl : null,
    })
    .where(eq(orders.id, orderId))
  await fulfillOrder(db, orderId, actor, { courier: label, trackingNumber: booked.trackingNumber })
  return { ...booked, courier: label, orderNumber: ready.order.number }
}

/** Marks a booking that didn't finish and tells the team once, so someone checks the courier's portal. */
async function bookingUnfinished(db: Db, orderId: string, number: number, courier: string) {
  const [marked] = await db
    .update(orders)
    .set({ courierStatus: BOOKING_UNFINISHED })
    .where(and(eq(orders.id, orderId), or(isNull(orders.courierStatus), ne(orders.courierStatus, BOOKING_UNFINISHED))))
    .returning({ id: orders.id })
  if (!marked) return
  await notifyTeam(db, {
    kind: 'order',
    orderId,
    actorType: 'system',
    body: `Order #${number}: the ${courier} booking didn’t finish. Check ${courier}’s portal before booking again.`,
  })
}

/** Bookings cut off midway (the server stopped during the call): the team hears once. Run with tracking. */
export async function findUnfinishedBookings(db: Db, now = new Date()) {
  const stuck = await db
    .select({ id: orders.id, number: orders.number, plug: orders.courierPlug })
    .from(orders)
    .where(
      and(
        eq(orders.status, 'confirmed'),
        lt(orders.courierBookingAt, new Date(now.getTime() - BOOKING_TAKES_MS)),
        or(isNull(orders.courierStatus), ne(orders.courierStatus, BOOKING_UNFINISHED)),
      ),
    )
    .limit(50)
  for (const o of stuck) {
    const courier = o.plug && o.plug in COURIER_INFO ? COURIER_INFO[o.plug as CourierId].label : 'the courier'
    await bookingUnfinished(db, o.id, o.number, courier)
  }
  return stuck.length
}

const CHECK_EVERY_MS = 3 * 60 * 60 * 1000

/**
 * Asks each courier where its booked parcels are, a few hours apart: a delivered one is marked delivered (the
 * customer got it), a returned one is marked returned and tells the team, and going out for delivery or a failed
 * attempt (the courier still has it) is recorded once each time, so the shop can reach the customer that day. One courier failing
 * doesn't stop the others. `plugFor` is the shop's courier by id (made-up ones in checks).
 */
export async function trackDeliveries(
  db: Db,
  now = new Date(),
  plugFor: (id: string) => Promise<CourierPlug | null> = (id) => enabledCourier(db, id),
) {
  const due = await db
    .select({
      id: orders.id,
      number: orders.number,
      plug: orders.courierPlug,
      tracking: orders.trackingNumber,
      stage: orders.courierStage,
    })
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
  const result = { checked: 0, outForDelivery: 0, delivered: 0, attemptFailed: 0, returned: 0, failed: 0 }
  for (const order of due) {
    if (!order.plug || !order.tracking) continue
    if (!plugs.has(order.plug)) plugs.set(order.plug, await plugFor(order.plug))
    const plug = plugs.get(order.plug)
    if (!plug) continue
    try {
      const { status, stage } = await plug.track(order.tracking)
      result.checked++
      await db
        .update(orders)
        .set({ courierStatus: status, courierStage: stage, courierCheckedAt: now })
        .where(eq(orders.id, order.id))
      const courier = COURIER_INFO[plug.id].label
      if (stage === 'out_for_delivery' && order.stage !== 'out_for_delivery') {
        await markOutForDelivery(db, order.id, { ai: true, name: courier }, `${courier}: ${status}`)
        result.outForDelivery++
      } else if (stage === 'attempt_failed' && order.stage !== 'attempt_failed') {
        // Once per attempt: the courier keeps saying so until it moves again or gives up.
        await markAttemptFailed(db, order.id, { ai: true, name: courier }, `${courier}: ${status}`)
        await notifyTeam(db, {
          kind: 'order',
          orderId: order.id,
          actorType: 'system',
          body: `Order #${order.number}: ${courier} couldn’t deliver it (${status})`,
        })
        result.attemptFailed++
      } else if (stage === 'delivered') {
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

/** Every shop with parcels still out or a booking left unfinished, each in its own shop; run by the worker every hour. */
export async function trackAllDeliveries(db: Db) {
  const shops = await db
    .selectDistinct({ shopId: orders.shopId })
    .from(orders)
    .where(
      or(
        and(
          isNotNull(orders.courierPlug),
          eq(orders.status, 'fulfilled'),
          isNull(orders.deliveredAt),
          isNull(orders.returnedAt),
        ),
        and(eq(orders.status, 'confirmed'), isNotNull(orders.courierBookingAt)),
      ),
    )
  for (const { shopId } of shops) {
    await inShop(shopId, async () => {
      await findUnfinishedBookings(db)
      await trackDeliveries(db)
    }).catch((err) => log.warn('[couriers] tracking failed:', err instanceof Error ? err.message : err))
  }
}
