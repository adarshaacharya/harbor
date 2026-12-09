/**
 * What the AI may suggest with a product, with made-up products and orders in the dev shop (removed afterwards) and
 * no AI: the owner's picks in their order, a hidden product never suggested, and, for a product with no picks, what
 * customers bought in the same order at least twice in the last year, most first; once-only, cancelled and old orders
 * left out. Writes goes-with.report.json.
 *
 *   pnpm --filter @harbor/db check:goes-with
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import {
  boughtTogether,
  contacts,
  eq,
  getDb,
  goesWith,
  inArray,
  inShop,
  orderItems,
  orders,
  products,
  productVariants,
  sql,
} from '../src/index.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const DAY = 86_400_000

await inShop(shop.id, async () => {
  const made = { products: [] as string[], orders: [] as string[], contact: '' }
  const product = async (name: string, active = true) => {
    const [p] = await db.insert(products).values({ name, active, currency: 'NPR' }).returning({ id: products.id })
    if (!p) throw new Error('No product')
    const [v] = await db
      .insert(productVariants)
      .values({ productId: p.id, label: 'Default', price: 100, stock: 5 })
      .returning({ id: productVariants.id })
    if (!v) throw new Error('No variant')
    made.products.push(p.id)
    return { id: p.id, variant: v.id }
  }
  try {
    const jeans = await product('Pairs check jeans')
    const belt = await product('Pairs check belt')
    const wrap = await product('Pairs check gift wrap')
    const hidden = await product('Pairs check hidden', false)
    const kurta = await product('Pairs check kurta')
    const dupatta = await product('Pairs check dupatta')
    const shawl = await product('Pairs check shawl')
    const socks = await product('Pairs check socks')
    await db
      .update(products)
      .set({ pairsWith: [wrap.id, hidden.id, belt.id] })
      .where(eq(products.id, jeans.id))

    const [contact] = await db.insert(contacts).values({ name: 'Pairs check' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    made.contact = contact.id
    const { rows } = await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
    let number = rows[0]?.next ?? 1001
    const order = async (items: string[], { status = 'confirmed' as const, daysAgo = 10 } = {}) => {
      const [o] = await db
        .insert(orders)
        .values({
          number: number++,
          contactId: contact.id,
          currency: 'NPR',
          subtotal: 200,
          total: 200,
          createdBy: 'user',
          status,
          createdAt: new Date(Date.now() - daysAgo * DAY),
        })
        .returning({ id: orders.id })
      if (!o) throw new Error('No order')
      made.orders.push(o.id)
      await db.insert(orderItems).values(
        items.map((variantId) => ({
          orderId: o.id,
          variantId,
          productName: 'x',
          variantLabel: 'Default',
          unitPrice: 100,
          quantity: 1,
        })),
      )
    }
    // Kurta with dupatta 3 times, with shawl twice, with socks once; with shawl again but cancelled, and long ago.
    for (let i = 0; i < 3; i++) await order([kurta.variant, dupatta.variant])
    for (let i = 0; i < 2; i++) await order([kurta.variant, shawl.variant])
    await order([kurta.variant, socks.variant])
    await order([kurta.variant, shawl.variant], { status: 'cancelled' as never })
    await order([kurta.variant, socks.variant], { daysAgo: 400 })
    await order([kurta.variant, socks.variant], { daysAgo: 400 })
    // Jeans bought with socks often: the owner's picks still come first and alone.
    for (let i = 0; i < 3; i++) await order([jeans.variant, socks.variant])

    const found = await goesWith(db, [jeans.id, kurta.id, belt.id])
    const names = (id: string) => (found.get(id) ?? []).map((g) => `${g.name.replace('Pairs check ', '')} (${g.why})`)
    check(
      'the owner’s picks in their order, a hidden one left out, nothing bought-together mixed in',
      JSON.stringify(names(jeans.id)) === JSON.stringify(['gift wrap (shop’s pick)', 'belt (shop’s pick)']),
      JSON.stringify(names(jeans.id)),
    )
    check(
      'no picks: what customers bought with it at least twice this year, most first',
      JSON.stringify(names(kurta.id)) ===
        JSON.stringify(['dupatta (bought together in 3 orders)', 'shawl (bought together in 2 orders)']),
      JSON.stringify(names(kurta.id)),
    )
    check('nothing picked or bought with it: nothing', names(belt.id).length === 0, JSON.stringify(names(belt.id)))
    const listed = await boughtTogether(db, [kurta.id])
    check(
      'the picker’s “often bought with it” matches',
      listed.map((r) => r.other).join() === [dupatta.id, shawl.id].join(),
      JSON.stringify(listed),
    )
  } finally {
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (made.products.length) await db.delete(products).where(inArray(products.id, made.products))
    if (made.contact) await db.delete(contacts).where(eq(contacts.id, made.contact))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./goes-with.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
