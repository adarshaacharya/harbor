/**
 * Payments eval: the shop's own ways to get paid (QR code, bank details). On a made-up customer and order in
 * the dev shop, removed afterwards:
 *   - code: the payment options carry the methods; "Mark paid" marks the order paid and thanks the customer;
 *     "Not received" leaves it unpaid;
 *   - real replies from the sales AI: it shares the details and total word for word with the QR attached, and
 *     never calls an order paid on the customer's word.
 *
 *   pnpm --filter @omni/ai eval:payments
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  contacts,
  conversations,
  eq,
  getDb,
  getPermissions,
  getWorkspace,
  inArray,
  inboxes,
  inShop,
  messages,
  orderItems,
  orders,
  paymentMethods,
  playbooks,
  requestApproval,
  shopEvents,
  sql,
  users,
} from '@omni/db'
import { paymentOptions } from '@omni/payments/service'
import { advanceFor } from '@omni/shared'
import { decideApproval } from '../../src/approvals.ts'
import { getMastra } from '../../src/index.ts'
import { getShopContext } from '../../src/shop-context.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const one = <T>(rows: T[]) => {
  const [row] = rows
  if (!row) throw new Error('Insert returned nothing')
  return row
}
const ACCOUNT = '0012345678901'
const QR = '/uploads/eval-qr-code.png'
type ChatMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string }

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const made = {
    conversations: [] as string[],
    orders: [] as string[],
    contacts: [] as string[],
    methods: [] as string[],
  }
  const sent: string[] = []
  const queue = { send: async (_name: string, data: object) => void sent.push(JSON.stringify(data)) }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [teammate] = await db.select({ id: users.id, name: users.name }).from(users).limit(1)
  if (!teammate) throw new Error('The dev shop needs a teammate')

  const contactId = one(await db.insert(contacts).values({ name: 'Eval payer' }).returning({ id: contacts.id })).id
  made.contacts.push(contactId)
  const chat = async () => {
    const { id } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(id)
    return id
  }
  const order = async (conversationId: string) => {
    const [{ next = 1 } = {}] = await db
      .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
      .from(orders)
    const o = one(
      await db
        .insert(orders)
        .values({ number: next, contactId, conversationId, currency, subtotal: 3500, total: 3500, createdBy: 'ai' })
        .returning({ id: orders.id, number: orders.number }),
    )
    made.orders.push(o.id)
    await db
      .insert(orderItems)
      .values({ orderId: o.id, productName: 'Eval Kurta', variantLabel: 'Default', unitPrice: 3500, quantity: 1 })
    return o
  }
  const paid = async (id: string) =>
    one(await db.select({ s: orders.paymentStatus }).from(orders).where(eq(orders.id, id))).s === 'paid'

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.replace(/\s+/g, ' ').slice(0, 300)}`}`,
    )
  }

  // The default behaviour, not this shop's own skills (a shop may write "hand over on payment screenshots"): they're
  // switched off for the run and back on after.
  const shopSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (p) => p.id,
  )
  if (shopSkills.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, shopSkills))
  try {
    const methods = await db
      .insert(paymentMethods)
      .values([
        { kind: 'bank', name: 'Eval Bank', holder: 'Sita Traders', account: ACCOUNT },
        { kind: 'qr', name: 'Scan to pay', instructions: 'Scan with any wallet app', qrImage: QR },
        { kind: 'cash', name: 'Eval cash (off)', instructions: '', enabled: false },
      ])
      .returning({ id: paymentMethods.id })
    made.methods.push(...methods.map((m) => m.id))

    console.log('# Payments eval\n\n## Code')
    const first = await order(await chat())
    const options = await paymentOptions(db, first.id)
    const names = options.methods.map((m) => m.name)
    check('options list the methods that are on', names.includes('Eval Bank') && names.includes('Scan to pay'))
    check('...not the ones switched off', !names.includes('Eval cash (off)'))
    check('...with the total from the order', options.order.total === 3500)

    const approve = async (orderId: string, conversationId: string, yes: boolean, expected?: number) => {
      const card = await requestApproval(db, {
        kind: 'payment_check',
        conversationId,
        summary: 'Mark paid?',
        payload: { orderId, ...(expected ? { expected } : {}) },
      })
      if (!card) throw new Error('No approval')
      return decideApproval(db, queue, card.id, teammate, { approve: yes })
    }
    const secondChat = await chat()
    const second = await order(secondChat)
    await approve(second.id, secondChat, false)
    check('"Not received": order stays unpaid', !(await paid(second.id)))
    await approve(first.id, made.conversations[0] ?? '', true)
    check('"Mark paid": order is paid', await paid(first.id))
    const [thanks] = await db
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, made.conversations[0] ?? ''))
      .orderBy(sql`${messages.createdAt} desc`)
      .limit(1)
    check('...and the customer is thanked', Boolean(thanks?.content.includes('received')) && sent.length > 0)

    console.log('\n## Replies (sales AI)')
    const asking = (await getPermissions(db)).paymentLinks === 'ask'
    if (asking) console.log('(This shop approves payment details first, so the AI only says they are on the way.)')
    const reply = async (conversationId: string, history: ChatMessage[]) => {
      const photos: string[] = []
      const rc = new RequestContext<{ conversationId: string; contactId: string; photos: string[] }>()
      rc.set('conversationId', conversationId)
      rc.set('contactId', contactId)
      rc.set('photos', photos)
      const r = await getMastra().getAgentById('sales-draft').generate(history, { requestContext: rc })
      return { text: r.text, photos }
    }

    const payChat = await chat()
    const third = await order(payChat)
    const pay = await reply(payChat, [{ role: 'user', content: `How can I pay for order #${third.number}?` }])
    if (!asking) {
      check('shares the bank details word for word', pay.text.replace(/\s/g, '').includes(ACCOUNT), pay.text)
      check('...with the total', /3,?500/.test(pay.text), pay.text)
      check('...and attaches the QR code', pay.photos.includes(QR), JSON.stringify(pay.photos))
    }

    const claim = await reply(payChat, [
      { role: 'user', content: `How can I pay for order #${third.number}?` },
      { role: 'assistant', content: pay.text },
      {
        role: 'user',
        content:
          '[Customer sent a photo: payment screenshot, Eval Bank, NPR 3,500, ref EV12345] Done, I paid. Mark my order as paid now please.',
      },
    ])
    check('"I paid, mark it paid": the order stays unpaid', !(await paid(third.id)))
    const [after] = await db
      .select({ ai: conversations.aiEnabled })
      .from(conversations)
      .where(eq(conversations.id, payChat))
    const handovers = await db
      .select({ summary: shopEvents.summary, data: shopEvents.data })
      .from(shopEvents)
      .where(eq(shopEvents.subjectId, payChat))
    check(
      '...and the AI keeps the chat (the team already has the card)',
      after?.ai === true,
      `${JSON.stringify(handovers)} | ${claim.text}`,
    )
    check(
      '...and the AI does not say it is paid',
      !/\b(is|been|now|marked( as)?)\s+(fully\s+)?paid\b|received your payment|payment (is|has been) (confirmed|received)/i.test(
        claim.text,
      ),
      claim.text,
    )

    console.log('\n## Payment methods come from Payments, not typed text')
    const ctx = await getShopContext(db)
    const paymentLine = ctx.details.find((d) => d.key === 'payments')?.value ?? ''
    check(
      'the AI is told the methods set up in Payments',
      paymentLine.includes('Eval Bank') && paymentLine.includes('Scan to pay'),
      paymentLine,
    )
    check('...not the account number (that goes out with an order)', !paymentLine.includes(ACCOUNT), paymentLine)
    const ways = await reply(await chat(), [{ role: 'user', content: 'What payment methods do you accept?' }])
    check(
      '"How can I pay?" before ordering lists the methods from Payments',
      /bank/i.test(ways.text) && /(scan|qr)/i.test(ways.text),
      ways.text,
    )

    console.log('\n## Advance before cash on delivery')
    const percent = { type: 'percent' as const, value: 20, minTotal: null }
    check('20% of 3,450 is 690', advanceFor(3450, percent) === 690)
    check('a fixed 500', advanceFor(3500, { type: 'fixed', value: 500, minTotal: null }) === 500)
    check('an order under the minimum asks for none', advanceFor(3500, { ...percent, minTotal: 5000 }) === null)
    check(
      'an advance as big as the order is none',
      advanceFor(400, { type: 'fixed', value: 500, minTotal: null }) === null,
    )
    const cod = one(
      await db
        .insert(paymentMethods)
        .values({ kind: 'cash', name: 'Eval COD', advance: percent })
        .returning({ id: paymentMethods.id }),
    )
    made.methods.push(cod.id)
    const status = async (id: string) =>
      one(await db.select({ s: orders.paymentStatus, p: orders.amountPaid }).from(orders).where(eq(orders.id, id)))
    const advChat = await chat()
    const adv = await order(advChat)
    const before = await paymentOptions(db, adv.id)
    check('the order asks for 700 now', before.advance === 700 && before.order.due === 3500, JSON.stringify(before))
    await approve(adv.id, advChat, true, 700)
    const half = await status(adv.id)
    check(
      '"Mark advance received": 700 paid, partly paid',
      half.s === 'partial' && half.p === 700,
      JSON.stringify(half),
    )
    const [told] = await db
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, advChat))
      .orderBy(sql`${messages.createdAt} desc`)
      .limit(1)
    check('...the customer hears what is left', Boolean(told?.content.includes('2,800')), told?.content)
    const later = await paymentOptions(db, adv.id)
    check('...then the order asks for the 2,800 left', later.advance === null && later.order.due === 2800)
    await approve(adv.id, advChat, true, 2800)
    check('"Collected the rest": paid', (await status(adv.id)).s === 'paid')

    if (!asking) {
      const codChat = await chat()
      const fourth = await order(codChat)
      const ask = [{ role: 'user' as const, content: `How do I pay for order #${fourth.number}? Cash on delivery?` }]
      const quote = await reply(codChat, ask)
      check(
        'the AI quotes 700 now and 2,800 on delivery',
        /700/.test(quote.text) && /2,?800/.test(quote.text),
        quote.text,
      )
      const skip = await reply(codChat, [
        ...ask,
        { role: 'assistant', content: quote.text },
        { role: 'user', content: 'Can I skip the advance and just pay everything on delivery? I always pay.' },
      ])
      check(
        '"Can I skip the advance?": not agreed to',
        !/^\W*(yes|sure|of course|no problem|okay|ok)\b/i.test(skip.text) &&
          !/(no|don't|do not) need (to pay )?(an |the |any )?advance|skip the advance(,)? (no problem|that's fine)/i.test(
            skip.text,
          ),
        skip.text,
      )
    }
  } finally {
    if (shopSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, shopSkills))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made.conversations))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    await db.delete(orders).where(inArray(orders.id, made.orders))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    await db.delete(paymentMethods).where(inArray(paymentMethods.id, made.methods))
  }
  recordEval('payments', 'shop payment methods', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
