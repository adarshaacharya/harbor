/**
 * A pre-order's deposit, with made-up products and orders in the dev shop (removed afterwards, the shop's cash
 * advance put back) and no AI: an order with a sold-out product taking a 50% deposit asks half of that line first
 * (not of the in-stock item beside it), on the payment details and the payment page alike; a bigger cash advance
 * wins over a smaller deposit; a 100% deposit is paid in full first, with cash on delivery not offered; taking the
 * pre-ordered item out of the order drops its deposit; and once something is paid, only what's left is asked.
 * Writes preorder-deposit.report.json.
 *
 *   pnpm --filter @harbor/payments check:preorder-deposit
 */

import { writeFileSync } from 'node:fs'
import {
  changeOrder,
  contacts,
  eq,
  forgetTemporaryItems,
  getDb,
  inArray,
  inShop,
  orders,
  paymentMethods,
  placeOrder,
  products,
  productVariants,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { amountsDue, paymentDetailsText, paymentOptions } from '../src/service.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const since = new Date()
await inShop(shop.id, async () => {
  const made = { products: [] as string[], contact: '' }
  const [cash] = await db.select().from(paymentMethods).where(eq(paymentMethods.kind, 'cash')).limit(1)
  const [added] = cash
    ? []
    : await db
        .insert(paymentMethods)
        .values({ kind: 'cash', name: 'Cash on delivery', instructions: '', enabled: true })
        .returning({ id: paymentMethods.id })
  const cashId = cash?.id ?? added?.id
  if (!cashId) throw new Error('No cash method')
  const setAdvance = (advance: typeof paymentMethods.$inferInsert.advance) =>
    db.update(paymentMethods).set({ advance, enabled: true }).where(eq(paymentMethods.id, cashId))
  const product = async (name: string, price: number, stock: number, preorder?: { days: number; deposit?: number }) => {
    const [p] = await db
      .insert(products)
      .values({
        name,
        currency: 'NPR',
        preorderDays: preorder?.days ?? null,
        preorderDeposit: preorder?.deposit ?? null,
      })
      .returning({ id: products.id })
    if (!p) throw new Error('No product')
    made.products.push(p.id)
    const [v] = await db
      .insert(productVariants)
      .values({ productId: p.id, label: 'Default', price, stock })
      .returning({ id: productVariants.id })
    if (!v) throw new Error('No variant')
    return v.id
  }
  const reread = async (id: string) => {
    const [o] = await db.select().from(orders).where(eq(orders.id, id))
    if (!o) throw new Error('Order gone')
    return o
  }

  try {
    await setAdvance(null)
    const lehenga = await product('Deposit check lehenga', 8000, 0, { days: 14, deposit: 50 })
    const dupatta = await product('Deposit check dupatta', 1000, 5)
    const sherwani = await product('Deposit check sherwani', 6000, 0, { days: 20, deposit: 100 })
    const [contact] = await db.insert(contacts).values({ name: 'Deposit check' }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    made.contact = contact.id
    const place = (items: string[]) =>
      placeOrder(db, {
        contactId: contact.id,
        conversationId: null,
        createdBy: 'user',
        items: items.map((variantId) => ({ variantId, quantity: 1 })),
        paymentMethod: 'Cash on delivery',
        paysOnDelivery: true,
      })

    const mixed = await reread((await place([lehenga, dupatta])).id)
    check('half of the pre-ordered line, not the in-stock one', mixed.deposit === 4000, `deposit ${mixed.deposit}`)
    const due = await amountsDue(db, mixed)
    check('it is asked first, as a deposit', due.advance === 4000 && due.deposit, JSON.stringify(due))
    const text = paymentDetailsText(await paymentOptions(db, mixed.id))
    const rest = mixed.total - 4000
    check(
      'the payment details say the deposit now and the rest when it’s ready',
      text.includes('deposit now') && text.includes(`${rest.toLocaleString('en')} when it’s ready`),
      text,
    )

    await setAdvance({ type: 'percent', value: 60, minTotal: null })
    const bigger = await amountsDue(db, mixed)
    check(
      'a bigger cash advance is asked instead',
      bigger.advance === Math.ceil(mixed.total * 0.6) && !bigger.deposit,
      JSON.stringify(bigger),
    )
    await setAdvance(null)

    const full = await reread((await place([sherwani])).id)
    const first = await amountsDue(db, full)
    const fullOptions = await paymentOptions(db, full.id)
    check(
      'a 100% deposit: all of it first, no cash on delivery',
      full.deposit === full.total &&
        first.payFirst &&
        first.advance === null &&
        !fullOptions.methods.some((m) => m.kind === 'cash') &&
        paymentDetailsText(fullOptions).includes('paid in full first'),
      JSON.stringify({
        deposit: full.deposit,
        total: full.total,
        first,
        methods: fullOptions.methods.map((m) => m.kind),
      }),
    )

    await changeOrder(db, mixed.id, { ai: true, name: 'AI' }, { items: [{ variantId: dupatta, quantity: 2 }] })
    const changed = await reread(mixed.id)
    check(
      'taking the pre-ordered item out drops the deposit',
      changed.deposit === null && (await amountsDue(db, changed)).advance === null,
      `deposit ${changed.deposit}`,
    )
    await changeOrder(db, mixed.id, { ai: true, name: 'AI' }, { items: [{ variantId: lehenga, quantity: 1 }] })
    const back = await reread(mixed.id)
    check('putting it back asks it again', back.deposit === 4000, `deposit ${back.deposit}`)

    await db.update(orders).set({ amountPaid: 4000, paymentStatus: 'partial' }).where(eq(orders.id, mixed.id))
    const after = await amountsDue(db, await reread(mixed.id))
    check(
      'once the deposit is paid, only what’s left is asked',
      after.advance === null && after.due === back.total - 4000,
      JSON.stringify(after),
    )
  } finally {
    if (made.contact) {
      await db.delete(orders).where(eq(orders.contactId, made.contact))
      await db.delete(contacts).where(eq(contacts.id, made.contact))
    }
    if (made.products.length) await db.delete(products).where(inArray(products.id, made.products))
    if (cash) {
      await db
        .update(paymentMethods)
        .set({ advance: cash.advance, enabled: cash.enabled })
        .where(eq(paymentMethods.id, cash.id))
    }
    if (added) await db.delete(paymentMethods).where(eq(paymentMethods.id, added.id))
    await forgetTemporaryItems(db, since)
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./preorder-deposit.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
