/**
 * Order tags, with a made-up product, customer, chat and orders in the dev shop (removed afterwards) and no AI: an
 * order placed with tags keeps them cleaned (trimmed, each once whatever its case); the AI resending the chat's
 * order adds to them; the team's tags replace them; tags in use are counted without case; and the Orders table
 * finds orders by a tag, both with the Tags filter and with search. Writes order-tags.report.json.
 *
 *   pnpm --filter @harbor/db check:order-tags
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import {
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  inShop,
  orders,
  orderTagCounts,
  placeOrder,
  products,
  productVariants,
  queryOrders,
  setOrderTags,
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

const run = Date.now().toString().slice(-6)
await inShop(shop.id, async () => {
  const made = { product: '', contact: '' }
  try {
    const [p] = await db
      .insert(products)
      .values({ name: `Tags check ${run}`, currency: 'NPR' })
      .returning({ id: products.id })
    if (!p) throw new Error('No product')
    made.product = p.id
    const [v] = await db
      .insert(productVariants)
      .values({ productId: p.id, label: 'Default', price: 500, stock: 20 })
      .returning({ id: productVariants.id })
    if (!v) throw new Error('No variant')
    const [contact] = await db.insert(contacts).values({ name: 'Tags check' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    made.contact = contact.id
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('No inbox')
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    const tag = `gift ${run}`
    const ai = (tags: string[]) =>
      placeOrder(db, {
        contactId: contact.id,
        conversationId: chat.id,
        createdBy: 'ai',
        items: [{ variantId: v.id, quantity: 1 }],
        tags,
      })
    const tagsOf = async (id: string) =>
      (await db.select({ tags: orders.tags }).from(orders).where(eq(orders.id, id)))[0]?.tags ?? []

    const placed = await ai([`  Gift   ${run} `, tag.toUpperCase(), 'fragile'])
    const first = await tagsOf(placed.id)
    check(
      'placed with tags: trimmed, each once (the first spelling kept)',
      JSON.stringify(first) === JSON.stringify([`Gift ${run}`, 'fragile']),
      JSON.stringify(first),
    )

    await ai(['VIP', 'Fragile'])
    const merged = await tagsOf(placed.id)
    check(
      'the AI resending the order adds to its tags',
      JSON.stringify(merged) === JSON.stringify([`Gift ${run}`, 'fragile', 'VIP']),
      JSON.stringify(merged),
    )

    await setOrderTags(db, placed.id, [tag, 'Call first'])
    const set = await tagsOf(placed.id)
    check(
      'the team’s tags replace them',
      JSON.stringify(set) === JSON.stringify([tag, 'Call first']),
      JSON.stringify(set),
    )

    const counts = await orderTagCounts(db)
    check(
      'tags in use are counted',
      counts.some((c) => c.tag === tag && c.orders >= 1),
      JSON.stringify(counts.slice(0, 5)),
    )

    const filtered = await queryOrders(db, {
      page: 1,
      perPage: 20,
      sort: [],
      filters: [{ id: 'tags', operator: 'inArray', value: [tag], variant: 'multiSelect', filterId: 't' }],
    } as never)
    check(
      'the Tags filter finds it',
      filtered.rows.length === 1 && filtered.rows[0]?.id === placed.id,
      `${filtered.rows.length} rows`,
    )
    const searched = await queryOrders(db, {
      page: 1,
      perPage: 20,
      sort: [],
      filters: [],
      search: `gift ${run}`,
    } as never)
    check(
      'search finds it by tag',
      searched.rows.some((r) => r.id === placed.id),
      `${searched.rows.length} rows`,
    )
  } finally {
    if (made.contact) {
      await db.delete(orders).where(eq(orders.contactId, made.contact))
      await db.delete(contacts).where(eq(contacts.id, made.contact))
    }
    if (made.product) await db.delete(products).where(eq(products.id, made.product))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./order-tags.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
