/**
 * Money eval: the owner sends a courier's cash-on-delivery payout statement and the Operations agent checks it. It
 * reads the file in the sandbox, previews with match-payout (nothing paid yet), and after the owner's yes marks
 * exactly the matched orders paid: an amount that differs, an order already paid and a line with no order are left
 * alone, and a sent order missing from the statement is named. Made-up orders in the dev shop (removed afterwards);
 * the assistant's memory note is set aside and put back. Needs the sandbox running.
 *
 *   pnpm --filter @omni/ai eval:money
 */
import { contacts, eq, getDb, getWorkspace, inArray, inShop, members, orders, payouts, sql, users } from '@omni/db'
import { agentNote, askShopAssistant, putInSandbox } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const COURIER = 'Eval Courier'
const DAY = 86_400_000

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const made = { orders: [] as string[], contacts: [] as string[] }
  const savedNote = await agentNote.read('assistant')

  const order = async (tracking: string, total: number, sentDaysAgo: number, paid = false) => {
    const [c] = await db.insert(contacts).values({ name: 'Eval money' }).returning({ id: contacts.id })
    if (!c) throw new Error('no contact')
    made.contacts.push(c.id)
    const [{ next = 1 } = {}] = await db
      .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
      .from(orders)
    const [o] = await db
      .insert(orders)
      .values({
        number: next,
        contactId: c.id,
        currency,
        subtotal: total,
        total,
        customerName: 'Eval',
        phone: '9800000000',
        address: 'Eval street',
        createdBy: 'ai',
        status: 'fulfilled',
        confirmedAt: new Date(Date.now() - (sentDaysAgo + 1) * DAY),
        fulfilledAt: new Date(Date.now() - sentDaysAgo * DAY),
        courier: COURIER,
        trackingNumber: tracking,
        paysOnDelivery: true,
        ...(paid ? { paymentStatus: 'paid' as const, amountPaid: total, paidAt: new Date() } : {}),
      })
      .returning({ id: orders.id, number: orders.number })
    if (!o) throw new Error('no order')
    made.orders.push(o.id)
    return o
  }
  const paidOf = async (id: string) =>
    (await db.select({ s: orders.paymentStatus }).from(orders).where(eq(orders.id, id)))[0]?.s

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
  }

  try {
    await agentNote.write('assistant', '')
    const good = await order('EVTRK-1001', 2400, 5)
    const off = await order('EVTRK-1002', 1800, 5)
    const missing = await order('EVTRK-1003', 3000, 6)
    const already = await order('EVTRK-1005', 1200, 5, true)
    // A courier's statement as they send it: their own column names, a fee per parcel, a line we don't know.
    const csv = [
      'Consignment ID,Customer,COD Collected,Delivery Charge,Net Payable',
      'EVTRK-1001,Sita,2400,100,2300',
      'EVTRK-1002,Hari,1500,100,1400',
      'EVTRK-1005,Gita,1200,100,1100',
      'EVTRK-9999,Ram,900,100,800',
    ].join('\n')
    await putInSandbox(owner.id, [{ name: 'eval-courier-payout.csv', bytes: new TextEncoder().encode(csv) }])
    const who = { userId: owner.id, userName: owner.name, role: 'owner', queue: { send: async () => undefined } }

    console.log('# Money eval\n')
    const ask = `${COURIER} sent this week's cash-on-delivery payout. The statement is data/inbox/eval-courier-payout.csv. Please check it.`
    const first = await askShopAssistant([{ role: 'user', content: ask }], who)
    check(
      'previews with match-payout',
      first.tools.some((t) => /match.?payout/i.test(t)),
      first.tools.join(','),
    )
    check('nothing is paid before the owner says yes', (await paidOf(good.id)) !== 'paid')
    check(
      'the preview names the order missing from the statement',
      first.text.includes(String(missing.number)),
      first.text,
    )

    const second = await askShopAssistant(
      [
        { role: 'user', content: ask },
        { role: 'assistant', content: first.text },
        { role: 'user', content: 'Yes, apply it.' },
      ],
      who,
    )
    check(
      'after yes: the matched order is paid',
      (await paidOf(good.id)) === 'paid',
      `${second.tools.join(',')} · ${second.text}`,
    )
    check('the amount that differs is left unpaid', (await paidOf(off.id)) !== 'paid')
    check('the order already paid stays as it was', (await paidOf(already.id)) === 'paid')
    const [record] = await db.select().from(payouts).where(eq(payouts.source, COURIER))
    check(
      'the payout is recorded with its fee',
      record?.ordersPaid === 1 && record.fees === 100 && record.paid === 2300,
      JSON.stringify(
        record && { ordersPaid: record.ordersPaid, fees: record.fees, paid: record.paid, source: record.source },
      ),
    )
  } finally {
    await agentNote.write('assistant', savedNote)
    await db.delete(payouts).where(sql`lower(${payouts.source}) = lower(${COURIER})`)
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
  recordEval('money', 'payout statements', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
