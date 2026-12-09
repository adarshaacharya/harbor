import { addShopEvent, type Db, sql } from '@harbor/db'
import type { ShopifyStore } from './shopify/api.ts'
import { type LeftCart, shopifyLeftCarts } from './shopify/carts.ts'
import { activeStore } from './store.ts'

const HOUR = 3_600_000
/** A checkout counts as left once nothing changed in it for this long. */
export const LEFT_AFTER_MS = HOUR
/** Older checkouts are let go: a reminder days later is more odd than helpful. */
const LOOK_BACK_MS = 48 * HOUR

/** The last 10 digits, so "+977 981-2345678" and "9812345678" match. */
const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10)

/** The customer's chat for a left checkout: someone who has written to the shop and didn't opt out. */
async function chatFor(db: Db, cart: LeftCart) {
  const phones = cart.phones.map(phoneKey).filter((p) => p.length >= 8)
  const email = cart.email?.trim().toLowerCase() || null
  if (phones.length === 0 && !email) return undefined
  const { rows } = await db.execute<{ conversation_id: string; contact_id: string; name: string | null }>(sql`
    select c.id as conversation_id, ct.id as contact_id, ct.name
    from contacts ct join conversations c on c.contact_id = ct.id
    where ct.opted_out_at is null
      and (${email}::text is not null and lower(ct.email) = ${email}
        or right(regexp_replace(coalesce(ct.phone, ''), '\\D', '', 'g'), 10) = any(${`{${phones.join(',')}}`}::text[]))
      and exists (select 1 from messages m where m.conversation_id = c.id and m.direction = 'inbound')
    order by c.last_message_at desc nulls last
    limit 1`)
  return rows[0]
}

/**
 * Finds checkouts left on the shop's Shopify store (unchanged for an hour, at most two days old) and records each
 * once as a `checkout.abandoned` event, for the "Finish your order" routine. Only customers who have chatted with
 * the shop are matched; nobody else is ever messaged. Run inside the shop. Returns how many were recorded.
 */
export async function findLeftCarts(db: Db, now = new Date()) {
  const store = await activeStore(db)
  if (store?.kind !== 'shopify') return 0
  const carts = await shopifyLeftCarts(
    store.creds as ShopifyStore,
    new Date(now.getTime() - LOOK_BACK_MS),
    new Date(now.getTime() - LEFT_AFTER_MS),
  )
  return recordLeftCarts(db, carts)
}

/** Records each left checkout whose customer has chatted with the shop, once. Run inside the shop. */
export async function recordLeftCarts(db: Db, carts: LeftCart[]) {
  let recorded = 0
  for (const cart of carts) {
    // Each checkout once, however many times it's seen.
    const { rows: seen } = await db.execute(sql`
      select 1 from shop_events where type = 'checkout.abandoned' and subject_id = ${cart.id} limit 1`)
    if (seen.length) continue
    const chat = await chatFor(db, cart)
    if (!chat) continue
    const who = chat.name ?? cart.name ?? 'A customer'
    await addShopEvent(db, {
      type: 'checkout.abandoned',
      subjectId: cart.id,
      summary: `${who} left a checkout: ${cart.items.join(', ')} (${cart.total})`.slice(0, 500),
      data: {
        cart: {
          conversationId: chat.conversation_id,
          contactId: chat.contact_id,
          url: cart.url,
          items: cart.items,
          total: cart.total,
        },
      },
    })
    recorded++
  }
  return recorded
}
