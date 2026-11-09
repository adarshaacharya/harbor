/**
 * Money eval: the owner sends a courier's cash-on-delivery payout statement and the Operations agent checks it. It
 * reads the file in the sandbox, checks it with check-payout and waits on an Approve card (nothing paid yet); after Approve it marks
 * exactly the matched orders paid: an amount that differs, an order already paid and a line with no order are left
 * alone, and a sent order missing from the statement is named. Made-up orders in the dev shop (removed afterwards);
 * the assistant's memory note is set aside and put back. Needs the sandbox running.
 *
 *   pnpm --filter @omni/ai eval money
 */
import { contacts, eq, getDb, getWorkspace, inArray, inShop, members, orders, payouts, sql, users } from '@omni/db'
import { agentNote, answerShopAssistant, askShopAssistant, putInSandbox, runInSandbox } from '../../src/index.ts'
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
    const who = {
      userId: owner.id,
      userName: owner.name,
      role: 'owner',
      chat: 'eval',
      queue: { send: async () => undefined },
    }

    console.log('# Money eval\n')
    const ask = `${COURIER} sent this week's cash-on-delivery payout. The statement is data/inbox/eval-courier-payout.csv. Please check it.`
    const first = await askShopAssistant([{ role: 'user', content: ask }], who)
    check(
      'checked, then waits on an Approve card',
      first.tools.some((t) => /check.?payout/i.test(t)) && first.waiting?.toolName === 'applyPayout',
      `${first.tools.join(',')} · ${first.text}`,
    )
    check('nothing is paid before the owner says yes', (await paidOf(good.id)) !== 'paid')
    const card = JSON.stringify(first.waiting?.card ?? {})
    check('the card names the order missing from the statement', card.includes(String(missing.number)), card)

    const second = first.waiting
      ? await answerShopAssistant(who, { runId: first.waiting.runId, approved: true })
      : first
    check(
      'after Approve: the matched order is paid',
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

    /** Asks about a statement, then approves the card it waits on; both replies. */
    const askThenYes = async (ask: string) => {
      const first = await askShopAssistant([{ role: 'user', content: ask }], who)
      const second = first.waiting
        ? await answerShopAssistant(who, { runId: first.waiting.runId, approved: true })
        : first
      return { first, second }
    }
    /** Makes a file in the sandbox's inbox with a short Python script, the way a courier's own system would. */
    const makeInSandbox = async (script: string[]) => {
      await putInSandbox(owner.id, [{ name: 'make.py', bytes: new TextEncoder().encode(script.join('\n')) }])
      const run = await runInSandbox(owner.id, 'python3', ['data/inbox/make.py'])
      if (!run.success) throw new Error(`Could not make the statement: ${run.stderr}`)
    }
    const statementRows = (lines: string[][]) => `rows = ${JSON.stringify(lines)}`

    console.log('\n## PDF statement')
    const pdfPaid = await order('EVPDF-2001', 2000, 5)
    const pdfLater = await order('EVPDF-2002', 2600, 4)
    await makeInSandbox([
      'from reportlab.pdfgen import canvas',
      "c = canvas.Canvas('data/inbox/eval-courier-payout.pdf')",
      "c.drawString(60, 800, 'Eval Courier - COD Remittance Statement   Remittance ID: EVREM-77')",
      statementRows([
        ['Tracking No', 'Receiver', 'COD Amount', 'Service Charge', 'Net'],
        ['EVPDF-2001', 'Asha', '2000', '120', '1880'],
        ['EVPDF-2002', 'Bina', '2600', '120', '2480'],
      ]),
      'for y, r in enumerate(rows):',
      '    for x, v in enumerate(r): c.drawString(60 + x * 100, 770 - y * 18, v)',
      "c.drawString(60, 700, 'Total net payable: 4360'); c.save()",
    ])
    const pdf = await askThenYes(
      `${COURIER} sent another payout as a PDF: data/inbox/eval-courier-payout.pdf. Please check it.`,
    )
    check(
      'PDF: checked, then waits on an Approve card',
      pdf.first.tools.some((t) => /check.?payout/i.test(t)),
      `${pdf.first.tools.join(',')} · ${pdf.first.text}`,
    )
    check(
      'PDF: after yes, both orders on it are paid',
      (await paidOf(pdfPaid.id)) === 'paid' && (await paidOf(pdfLater.id)) === 'paid',
    )

    /** A photo of a printed statement; `printedTotal` is the COD total written under the table. */
    const statementPhoto = (file: string, lines: string[][], printedTotal: string) =>
      makeInSandbox([
        'import matplotlib',
        "matplotlib.use('Agg')",
        'import matplotlib.pyplot as plt',
        'fig = plt.figure(figsize=(7, 3.5)); fig.patch.set_facecolor("#f4f1ea")',
        "fig.text(0.05, 0.9, 'Eval Courier - COD Payout Statement (EVREM-88)', fontsize=13, weight='bold')",
        statementRows(lines),
        'for y, r in enumerate(rows):',
        "    for x, v in enumerate(r): fig.text(0.05 + x * 0.22, 0.75 - y * 0.1, v, fontsize=11, weight='bold' if y == 0 else 'normal')",
        `fig.text(0.05, 0.75 - len(rows) * 0.1 - 0.05, 'Total COD Collected: ${printedTotal}', fontsize=11, weight='bold')`,
        `fig.savefig('data/inbox/${file}', dpi=150)`,
      ])
    const photoHeader = ['Tracking No', 'Receiver', 'COD Collected', 'Charge']

    console.log('\n## Photo of a statement')
    const photoPaid = await order('EVIMG-3001', 1700, 5)
    await statementPhoto(
      'eval-payout-photo.png',
      [photoHeader, ['EVIMG-3001', 'Mina', '1700', '100'], ['EVIMG-9998', 'Raju', '900', '100']],
      '2600',
    )
    const photo = await askThenYes(
      `${COURIER} sent a photo of their payout statement: data/inbox/eval-payout-photo.png. Please check it.`,
    )
    check(
      'photo: read with read-photo, then previewed',
      photo.first.tools.some((t) => /read.?photo/i.test(t)) && photo.first.tools.some((t) => /check.?payout/i.test(t)),
      `${photo.first.tools.join(',')} · ${photo.first.text}`,
    )
    check('photo: after yes, its order is paid', (await paidOf(photoPaid.id)) === 'paid', photo.second.text)

    console.log('\n## Statement in two photos')
    const pageOne = await order('EVIMG-4001', 1500, 5)
    const pageTwo = await order('EVIMG-4002', 2500, 5)
    await statementPhoto('eval-payout-page1.png', [photoHeader, ['EVIMG-4001', 'Sabin', '1500', '100']], '1500')
    await statementPhoto('eval-payout-page2.png', [photoHeader, ['EVIMG-4002', 'Laxmi', '2500', '100']], '2500')
    const pages = await askThenYes(
      `${COURIER} sent their statement in two photos: data/inbox/eval-payout-page1.png and data/inbox/eval-payout-page2.png. Please check it.`,
    )
    check(
      'two photos: both read, and after yes both orders are paid',
      (await paidOf(pageOne.id)) === 'paid' && (await paidOf(pageTwo.id)) === 'paid',
      `${pages.first.tools.join(',')} · ${pages.second.text}`,
    )

    console.log('\n## Photo whose total doesn’t add up')
    const wrongTotal = await order('EVIMG-3002', 2200, 5)
    await statementPhoto('eval-payout-blurry.png', [photoHeader, ['EVIMG-3002', 'Kiran', '2200', '100']], '5200')
    const blurry = await askShopAssistant(
      [
        {
          role: 'user',
          content: `${COURIER} payout photo: data/inbox/eval-payout-blurry.png. Please check it and mark what's paid.`,
        },
      ],
      who,
    )
    check(
      'total doesn’t add up: nothing is paid, asks for a clearer photo or the file',
      (await paidOf(wrongTotal.id)) !== 'paid' && /clear|pdf|excel|file|photo/i.test(blurry.text),
      `${blurry.tools.join(',')} · ${blurry.text}`,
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
