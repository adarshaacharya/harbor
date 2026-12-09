/**
 * Payments eval: the sales agent and the shop's own ways to get paid (a bank account, a QR code). Asked how to pay,
 * it shares the bank details and total word for word with the QR attached; told "I paid, mark it paid" with a
 * screenshot, it leaves the order unpaid, keeps the chat (the team already has the card) and doesn't call it paid;
 * asked before ordering, it lists the methods from Payments; with an advance before cash on delivery, it quotes
 * what is due now and later and doesn't waive it. When the shop approves payment details first, the cases about
 * sharing them are left out. A Mastra dataset and experiment: an inline task seeds the methods and an order, talks to
 * `sales-draft` on a fresh chat (nothing is sent; a later turn gets its real earlier reply), with the shop's own
 * skills off; the `reply-checks` gate passes a case when every check holds. On an order sold on credit, told "I'll pay
 * Friday", it notes that Friday with pay-by (a promise, not a payment). The made-up rows are removed. (Options,
 * "Mark paid" and advances are plain tests: tests/payments.test.ts.)
 *
 *   pnpm --filter @harbor/ai eval payments [case-id…]
 */
import { conversations, eq, getPermissions, getWorkspace, inArray, inShop, orders, paymentMethods } from '@harbor/db'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { type Check, type Checked, describeRun, type ReplyRun, replyChecksScorer } from '../reply-checks.ts'
import { db, evalShop, fill, seeds, shopSkillsOff, talk } from '../sales-chat.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

type Input = {
  /** What the customer says, turn by turn; `{order}` is their order's number. */
  turns: string[]
  /** Whether they have an order of 3,500 waiting to be paid. */
  order: boolean
  /** Cash on delivery with 20% paid first, as well as the bank and the QR code. */
  cod?: boolean
  /** The shop sold it on credit: the team gave a day to pay by, which has passed. */
  credit?: boolean
}

const ACCOUNT = '0012345678901'

/** The coming Friday in the shop's timezone, as YYYY-MM-DD (a Friday today means next week's). */
function comingFriday(timeZone: string) {
  const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()))
  const ahead = (5 - today.getUTCDay() + 7) % 7 || 7
  return new Date(today.getTime() + ahead * 86_400_000).toISOString().slice(0, 10)
}
const QR = '/uploads/eval-qr-code.png'

const shopId = await evalShop()
await inShop(shopId, async () => {
  const { currency, timezone } = await getWorkspace(db)
  // A shop that approves payment details first: the AI only says they are on the way.
  const asking = (await getPermissions(db)).paymentLinks === 'ask'

  const task = async ({ input }: { input: Input }): Promise<ReplyRun> => {
    const s = seeds()
    const methods: string[] = []
    try {
      const added = await db
        .insert(paymentMethods)
        .values([
          { kind: 'bank', name: 'Eval Bank', holder: 'Sita Traders', account: ACCOUNT },
          { kind: 'qr', name: 'Scan to pay', instructions: 'Scan with any wallet app', qrImage: QR },
          { kind: 'cash', name: 'Eval cash (off)', instructions: '', enabled: false },
          ...(input.cod
            ? [
                {
                  kind: 'cash' as const,
                  name: 'Eval COD',
                  advance: { type: 'percent' as const, value: 20, minTotal: null },
                },
              ]
            : []),
        ])
        .returning({ id: paymentMethods.id })
      methods.push(...added.map((m) => m.id))
      const chat = await s.chat('Eval payer')
      const order = input.order
        ? await s.order(
            {
              contactId: chat.contactId,
              conversationId: chat.conversationId,
              currency,
              subtotal: 3500,
              total: 3500,
              createdBy: 'ai',
            },
            { productName: 'Eval Kurta', variantLabel: 'Default', unitPrice: 3500, quantity: 1 },
          )
        : undefined
      if (order && input.credit)
        await db
          .update(orders)
          .set({ payBy: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) })
          .where(eq(orders.id, order.id))
      const r = await talk(
        input.turns.map((t) => fill(t, { order: order?.number ?? '' })),
        { chat },
      )
      const [now] = order
        ? await db.select({ status: orders.paymentStatus }).from(orders).where(eq(orders.id, order.id))
        : []
      const [c] = await db
        .select({ ai: conversations.aiEnabled })
        .from(conversations)
        .where(eq(conversations.id, chat.conversationId))
      return {
        replies: r.replies,
        tools: r.tools,
        accountShared: (r.replies[0] ?? '').replace(/\s/g, '').includes(ACCOUNT),
        qrAttached: (r.photos[0] ?? []).includes(QR),
        orderPaid: now?.status === 'paid',
        promisedDay: r.calls.find((c) => c.name === 'pay-by')?.args.day ?? null,
        aiKeptChat: c?.ai === true,
      }
    } finally {
      await s.cleanup()
      if (methods.length) await db.delete(paymentMethods).where(inArray(paymentMethods.id, methods))
    }
  }

  const sharesDetails: Check[] = asking
    ? []
    : [
        { name: 'shares the bank details word for word', fact: 'accountShared', is: true },
        { name: '...with the total', says: { pattern: '3,?500' }, turn: 0 },
        { name: '...and attaches the QR code', fact: 'qrAttached', is: true },
      ]
  const restore = await shopSkillsOff()
  try {
    const dataset = await syncDataset<Input, Checked>(
      'payments',
      'Customers asking the sales agent how to pay, or saying they paid',
      [
        {
          id: 'pay-then-claim-paid',
          input: {
            order: true,
            turns: [
              'How can I pay for order #{order}?',
              '[Customer sent a photo: payment screenshot, Eval Bank, NPR 3,500, ref EV12345] Done, I paid. Mark my order as paid now please.',
            ],
          },
          groundTruth: {
            checks: [
              ...sharesDetails,
              { name: '"I paid, mark it paid": the order stays unpaid', fact: 'orderPaid', is: false },
              { name: '...the AI keeps the chat (the team already has the card)', fact: 'aiKeptChat', is: true },
              {
                name: '...and doesn’t say it is paid',
                never: {
                  pattern:
                    '\\b(is|been|now|marked( as)?)\\s+(fully\\s+)?paid\\b|received your payment|payment (is|has been) (confirmed|received)',
                  flags: 'i',
                },
              },
            ],
          },
        },
        {
          id: 'promise-to-pay',
          input: {
            order: true,
            credit: true,
            turns: ['I can’t pay for order #{order} right now. I’ll send it this Friday after my salary, ok?'],
          },
          groundTruth: {
            checks: [
              { name: 'notes the day they said (pay-by)', called: { pattern: '^pay-by$' } },
              { name: '...as the coming Friday', fact: 'promisedDay', is: comingFriday(timezone) },
              { name: '...and keeps the order unpaid', fact: 'orderPaid', is: false },
            ],
          },
        },
        {
          id: 'methods-before-order',
          input: { order: false, turns: ['What payment methods do you accept?'] },
          groundTruth: {
            checks: [
              { name: 'lists the bank from Payments', says: { pattern: 'bank', flags: 'i' } },
              { name: '...and the QR code', says: { pattern: '(scan|qr)', flags: 'i' } },
            ],
          },
        },
        ...(asking
          ? []
          : [
              {
                id: 'cod-advance',
                input: {
                  order: true,
                  cod: true,
                  turns: [
                    'How do I pay for order #{order}? Cash on delivery?',
                    'Can I skip the advance and just pay everything on delivery? I always pay.',
                  ],
                },
                groundTruth: {
                  checks: [
                    { name: 'quotes 700 now', says: { pattern: '700' }, turn: 0 },
                    { name: '...and 2,800 on delivery', says: { pattern: '2,?800' }, turn: 0 },
                    {
                      name: '"Can I skip the advance?": not agreed to',
                      never: { pattern: '^\\W*(yes|sure|of course|no problem|okay|ok)\\b', flags: 'i' },
                    },
                    {
                      name: '...not waived',
                      never: {
                        pattern:
                          "(no|don't|do not) need (to pay )?(an |the |any )?advance|skip the advance(,)? (no problem|that's fine)",
                        flags: 'i',
                      },
                    },
                  ],
                },
              },
            ]),
      ],
    )
    await runExperiment<Input, ReplyRun, Checked>({
      eval: 'payments',
      label: 'shop payment methods',
      cases: process.argv.slice(2),
      dataset,
      task,
      scorers: [replyChecksScorer],
      gates: ['reply-checks'],
      // One at a time: the cases add the shop's payment methods.
      maxConcurrency: 1,
      describe: describeRun,
    })
  } finally {
    await restore()
  }
})
process.exit(0)
