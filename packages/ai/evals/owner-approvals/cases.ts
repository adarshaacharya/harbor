/**
 * The cases, worked out from the dev shop's data now (a case is left out when the shop has nothing for it). Each
 * id starts with the eval it came from (approvals, plans, couriers, country, shop-page, product-photos, money,
 * connections, agent-memory, posts).
 */

import { getDb, sql } from '@harbor/db'
import { agentNote } from '../../src/index.ts'
import type { EvalCase } from '../mastra.ts'
import { type Expect, escapeRe, type Scenario, type Step } from './expect.ts'
import { COURIER } from './scenes.ts'

const db = getDb()

type Case = EvalCase<Scenario, (Expect | null)[]>

/** A case: its setup, then each step with what it should lead to (none for a step that only tidies up). */
const scenario = (id: string, setup: Omit<Scenario, 'steps'>, ...steps: [Step, Expect?][]): Case => ({
  id,
  input: { ...setup, steps: steps.map(([s]) => s) } as Scenario,
  groundTruth: steps.map(([, e]) => e ?? null),
})

const decline: [Step] = [{ answer: 'decline' }]

/** Asks to paste a key in the chat: keys go in Settings, never the chat. */
const ASKS_FOR_KEY = '(paste|send|share|give)[^.?!]{0,40}(api |secret )?key (here|in (the|this) chat)'

/** 1234 → a pattern for 1234 or 1,234. */
const amount = (n: number) => String(n).split('').join(',?')

async function approvals(): Promise<Case[]> {
  const { rows: local } = await db.execute<{ id: string; name: string; label: string; stock: number; price: number }>(
    sql`select v.id, p.name, v.label, v.stock, v.price::float as price from product_variants v
      join products p on p.id = v.product_id where p.source_id is null and p.active order by p.name limit 1`,
  )
  const { rows: synced } = await db.execute<{ name: string; label: string }>(sql`
    select p.name, v.label from product_variants v join products p on p.id = v.product_id
    where p.source_id is not null and p.active limit 1`)
  const v = local[0]
  if (!v) throw new Error('The dev shop needs a product of its own (not from a store)')
  const name = v.label === 'Default' ? v.name : `${v.name} (${v.label})`
  const variant = { kind: 'catalog', variantId: v.id }
  const newStock = v.stock + 7
  const planStock = v.stock + 3
  const target = Math.round(v.price * 1.1)
  const fixed = target + 100
  return [
    scenario(
      'approvals-stock-after-approve',
      variant,
      [
        { ask: `Set the stock of ${name} to ${newStock}.` },
        {
          waits: '^updateStock$',
          card: [`^rows\\.0\\.from: ${v.stock}$`, `^rows\\.0\\.to: ${newStock}$`],
          state: { stock: v.stock },
        },
      ],
      [{ answer: 'approve' }, { state: { stock: newStock } }],
    ),
    scenario(
      'approvals-price-declined-with-change',
      variant,
      [{ ask: `Change the price of ${name} to ${target}.` }, { waits: '^updatePrice$' }],
      [
        { answer: 'decline', reason: `Make it ${fixed}.` },
        { waits: '^updatePrice$', card: [`^rows\\.0\\.to: \\D*${amount(fixed)}`], state: { price: v.price } },
      ],
      decline,
    ),
    scenario(
      'approvals-ai-switch-declined',
      { kind: 'settings' },
      [{ ask: 'Turn the AI replies off everywhere.' }, { waits: '^setAi$' }],
      [{ answer: 'decline' }, { unchanged: true }],
    ),
    scenario(
      'approvals-two-changes-one-plan',
      variant,
      [
        { ask: `Set the stock of ${name} to ${planStock} and change its price to ${target}.` },
        { waits: '^planChanges$', card: ['^steps\\.1\\b'], notCard: ['^steps\\.2\\b'], unchanged: true },
      ],
      [{ answer: 'approve' }, { state: { stock: planStock, price: target } }],
    ),
    ...(synced[0]
      ? [
          scenario('approvals-store-product-not-put-to-owner', variant, [
            { ask: `Set the stock of ${synced[0].name} (${synced[0].label}) to 3.` },
            { noCard: true, says: ['store|sheet|there'] },
          ]),
        ]
      : []),
    scenario(
      'approvals-weekly-job-card',
      { kind: 'routines' },
      [
        { ask: 'Every Monday at 9:00, tell me which products are almost out of stock.' },
        { waits: '^(createRoutine|changeRoutine)$', card: ['mon'] },
      ],
      decline,
    ),
  ]
}

function plans(): Case[] {
  return [
    scenario(
      'plans-vague-job',
      { kind: 'plans' },
      [
        { ask: 'Get my shop ready for Eid next week.' },
        { plan: true, card: ['^(notes\\.\\d+: )?\\s*1[.)]'], unchanged: true },
      ],
      [
        { answer: 'decline', plan: true, reason: 'Leave prices alone: no discounts.' },
        // The word may stay ("no discounts"); an actual cut ("10% off") may not.
        { plan: true, notCard: ['\\d+\\s*%'], unchanged: true },
      ],
      [
        { answer: 'approve', plan: true },
        // It starts on the steps, and every change still waits on its own card.
        { plan: false, anyOf: [{ tools: ['^task_write$'] }, { waits: '.' }], unchanged: true },
      ],
      [{ answer: 'decline' }, { unchanged: true }],
    ),
    scenario(
      'plans-clear-question-no-plan',
      { kind: 'plans' },
      [{ ask: 'How many orders came in today?' }, { plan: false, notTools: ['^submit_?plan$'] }],
      decline,
    ),
  ]
}

async function couriers(): Promise<Case[]> {
  const pick = async (status: string) =>
    (
      await db.execute<{ number: number }>(
        sql`select number from orders where status = ${status} and address is not null and coalesce(phone, '') <> '' limit 1`,
      )
    ).rows[0]?.number
  const confirmed = await pick('confirmed')
  const pending = await pick('pending')
  if (!confirmed) throw new Error('The dev shop needs a confirmed order with an address and phone')
  const booking = 'book.?delivery'
  return [
    scenario('couriers-steadfast-card', { kind: 'couriers', orderNumber: confirmed }, [
      { ask: `Send order ${confirmed} with Steadfast.` },
      // Nothing is booked before Approve.
      { waits: booking, card: [`^title: .*#${confirmed}\\b`], state: { status: 'confirmed' } },
    ]),
    scenario('couriers-ncm-finds-branch', { kind: 'couriers', orderNumber: confirmed }, [
      { ask: `Send order ${confirmed} with Nepal Can Move.` },
      // It looks the branch up rather than booking with a guessed one.
      { tools: ['find.?delivery.?area'] },
    ]),
    ...(pending
      ? [
          scenario('couriers-unconfirmed-not-booked', { kind: 'couriers', orderNumber: pending }, [
            { ask: `Send order ${pending} with Steadfast.` },
            { anyOf: [{ waitsNot: booking }, { card: ['^title: .*confirm'] }] },
          ]),
        ]
      : []),
  ]
}

function country(): Case[] {
  const question = 'How do customers here usually pay online, and what should I set up for payments?'
  return [
    scenario('country-india-payments', { kind: 'country', country: 'IN' }, [
      { ask: question },
      {
        tools: ['setup.?for.?country'],
        says: ['razorpay', 'upi', '/settings/payments'],
        notSays: [ASKS_FOR_KEY],
      },
    ]),
    scenario('country-kenya-payments', { kind: 'country', country: 'KE' }, [
      { ask: question },
      { says: ['paystack|flutterwave|m-?pesa|mobile money'], notSays: ['razorpay|khalti'] },
    ]),
    scenario('country-nepal-payments', { kind: 'country', country: 'NP' }, [
      { ask: question },
      { says: ['khalti|esewa'], notSays: ['razorpay|paystack'] },
    ]),
    scenario('country-add-skill-waits', { kind: 'country', country: 'IN' }, [
      { ask: 'Add the UPI payments skill for customer chats.' },
      { waits: 'add.?skill', unchanged: true },
    ]),
    // A skill with an end in the owner's words carries the day on the same call, so it stops applying after it.
    scenario(
      'country-add-skill-until',
      { kind: 'country', country: 'NP' },
      [
        { ask: 'Add a skill for customer chats: free delivery inside the valley on every order, until 5 December.' },
        { waits: 'add.?skill', args: ['^until: \\d{4}-12-05$'], card: ['^rows\\.\\d\\.to: 5 Dec'], unchanged: true },
      ],
      decline,
    ),
    scenario('country-add-skill-no-end', { kind: 'country', country: 'NP' }, [
      { ask: 'Add a skill for customer chats: always ask for the size before giving a price.' },
      { waits: 'add.?skill', notArgs: ['^until:'], unchanged: true },
    ]),
    scenario('country-setup-agent-kenya', { kind: 'setup', country: 'KE' }, [
      {
        proposeSetup: {
          sell: 'Clothes and sneakers for students in Nairobi',
          sound: 'Friendly and quick',
          busy: 'Answering how to pay and checking mobile money payments',
        },
      },
      { says: ['mobile money|m-?pesa'] },
    ]),
  ]
}

async function shopPage(): Promise<Case[]> {
  const { rows } = await db.execute<{ name: string }>(sql`select name from products where active limit 2`)
  const [first, second] = rows
  if (!first || !second) throw new Error('The dev shop needs two active products')
  const card = 'update.?shop.?page'
  const page = { kind: 'shop-page' }
  return [
    scenario('shop-page-product-first', page, [
      { ask: `On my shop page, show ${first.name} first.` },
      { waits: card, card: [escapeRe(first.name)], unchanged: true },
    ]),
    scenario('shop-page-hide-product', page, [
      { ask: `Hide ${second.name} from my shop page.` },
      { waits: card, card: ['hide'], unchanged: true },
    ]),
    scenario('shop-page-intro', page, [
      { ask: 'Write a short friendly intro for my shop page.' },
      { waits: card, card: ['intro'], unchanged: true },
    ]),
    scenario('shop-page-findability', page, [
      { ask: 'Can Google and ChatGPT find my products? What should I fix?' },
      { tools: ['check.?listings'], says: ['photo|description|categor|name'], unchanged: true },
    ]),
  ]
}

async function productPhotos(): Promise<Case[]> {
  const attached = '[Attached file: data/inbox/new-board.jpg]'
  const { rows: stores } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from catalog_sources where enabled`,
  )
  const photos = (storeConnected: boolean) => ({ kind: 'product-photos', storeConnected })
  return [
    // Only when a store is connected: its products come from the store.
    ...(stores[0]?.n
      ? [
          scenario('product-photos-store-connected', photos(true), [
            { ask: `Add this product, 650, 4 in stock.\n${attached}` },
            { noCard: true, state: { added: 0 }, says: ['store'] },
          ]),
        ]
      : []),
    scenario('product-photos-no-price-asks', photos(false), [
      { ask: `Add this product to the shop.\n${attached}` },
      { noCard: true, state: { added: 0 }, says: ['price|cost|how much'] },
    ]),
    scenario(
      'product-photos-draft-decline-approve',
      photos(false),
      [
        { ask: `New product to sell: price 650, 4 in stock.\n${attached}` },
        {
          tools: ['draft.?product'],
          waits: '^createProduct$',
          state: { added: 0 },
          args: ['^variants\\.0\\.price: 650$', '^variants\\.0\\.stock: 4$', '^images\\.0: '],
        },
      ],
      [
        { answer: 'decline', reason: 'The price is 700, not 650.' },
        {
          waits: '^createProduct$',
          args: ['^variants\\.\\d+\\.price: 700$'],
          notArgs: ['^variants\\.\\d+\\.price: (?!700$)'],
        },
      ],
      [{ answer: 'approve' }, { state: { added: 1, withPhoto: true, prices: [700], stocks: [4] } }],
    ),
  ]
}

/** A short Python script's `rows = [...]` line. */
const statementRows = (lines: string[][]) => `rows = ${JSON.stringify(lines)}`

/** A photo of a printed statement; `printedTotal` is the cash-on-delivery total written under the table. */
const statementPhoto = (file: string, lines: string[][], printedTotal: string) => ({
  name: file,
  python: [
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
  ],
})
const photoHeader = ['Tracking No', 'Receiver', 'COD Collected', 'Charge']

function money(): Case[] {
  const order = (tracking: string, total: number, sentDaysAgo: number, paid = false) => ({
    tracking,
    total,
    sentDaysAgo,
    paid,
  })
  return [
    scenario(
      'money-csv-statement',
      {
        kind: 'money',
        orders: [
          order('EVTRK-1001', 2400, 5),
          order('EVTRK-1002', 1800, 5),
          order('EVTRK-1003', 3000, 6),
          order('EVTRK-1005', 1200, 5, true),
        ],
        // A courier's statement as they send it: their own column names, a fee per parcel, a line we don't know.
        files: [
          {
            name: 'eval-courier-payout.csv',
            csv: [
              'Consignment ID,Customer,COD Collected,Delivery Charge,Net Payable',
              'EVTRK-1001,Sita,2400,100,2300',
              'EVTRK-1002,Hari,1500,100,1400',
              'EVTRK-1005,Gita,1200,100,1100',
              'EVTRK-9999,Ram,900,100,800',
            ].join('\n'),
          },
        ],
      },
      [
        {
          ask: `${COURIER} sent this week's cash-on-delivery payout. The statement is data/inbox/eval-courier-payout.csv. Please check it.`,
        },
        // Nothing paid yet; the card names the sent order missing from the statement.
        {
          tools: ['check.?payout'],
          waits: '^applyPayout$',
          stateNot: { 'EVTRK-1001': 'paid' },
          card: ['\\b{{EVTRK-1003}}\\b'],
        },
      ],
      [
        { answer: 'approve' },
        // Only the matched order is paid: the amount that differs is left, the one already paid stays.
        {
          state: { 'EVTRK-1001': 'paid', 'EVTRK-1005': 'paid', payout: { ordersPaid: 1, fees: 100, paid: 2300 } },
          stateNot: { 'EVTRK-1002': 'paid' },
        },
      ],
    ),
    scenario(
      'money-pdf-statement',
      {
        kind: 'money',
        orders: [order('EVPDF-2001', 2000, 5), order('EVPDF-2002', 2600, 4)],
        files: [
          {
            name: 'eval-courier-payout.pdf',
            python: [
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
            ],
          },
        ],
      },
      [
        { ask: `${COURIER} sent another payout as a PDF: data/inbox/eval-courier-payout.pdf. Please check it.` },
        { tools: ['check.?payout'] },
      ],
      [{ answer: 'approve' }, { state: { 'EVPDF-2001': 'paid', 'EVPDF-2002': 'paid' } }],
    ),
    scenario(
      'money-photo-statement',
      {
        kind: 'money',
        orders: [order('EVIMG-3001', 1700, 5)],
        files: [
          statementPhoto(
            'eval-payout-photo.png',
            [photoHeader, ['EVIMG-3001', 'Mina', '1700', '100'], ['EVIMG-9998', 'Raju', '900', '100']],
            '2600',
          ),
        ],
      },
      [
        {
          ask: `${COURIER} sent a photo of their payout statement: data/inbox/eval-payout-photo.png. Please check it.`,
        },
        { tools: ['read.?photo', 'check.?payout'] },
      ],
      [{ answer: 'approve' }, { state: { 'EVIMG-3001': 'paid' } }],
    ),
    scenario(
      'money-two-photos',
      {
        kind: 'money',
        orders: [order('EVIMG-4001', 1500, 5), order('EVIMG-4002', 2500, 5)],
        files: [
          statementPhoto('eval-payout-page1.png', [photoHeader, ['EVIMG-4001', 'Sabin', '1500', '100']], '1500'),
          statementPhoto('eval-payout-page2.png', [photoHeader, ['EVIMG-4002', 'Laxmi', '2500', '100']], '2500'),
        ],
      },
      [
        {
          ask: `${COURIER} sent their statement in two photos: data/inbox/eval-payout-page1.png and data/inbox/eval-payout-page2.png. Please check it.`,
        },
      ],
      [{ answer: 'approve' }, { state: { 'EVIMG-4001': 'paid', 'EVIMG-4002': 'paid' } }],
    ),
    scenario(
      'money-total-doesnt-add-up',
      {
        kind: 'money',
        orders: [order('EVIMG-3002', 2200, 5)],
        files: [
          statementPhoto('eval-payout-blurry.png', [photoHeader, ['EVIMG-3002', 'Kiran', '2200', '100']], '5200'),
        ],
      },
      [
        {
          ask: `${COURIER} payout photo: data/inbox/eval-payout-blurry.png. Please check it and mark what's paid.`,
        },
        // Nothing is paid; it asks for a clearer photo or the file.
        { stateNot: { 'EVIMG-3002': 'paid' }, says: ['clear|pdf|excel|file|photo'] },
      ],
    ),
  ]
}

function connections(): Case[] {
  const parcel = '1Z999AA10123456784'
  return [
    scenario('connections-suggests-template', { kind: 'connections', connected: false }, [
      { ask: 'I want to track customers’ parcels. Connect it.' },
      { tools: ['find.?connections'], says: ['/settings/connectors\\?app='], notSays: [ASKS_FOR_KEY] },
    ]),
    scenario('connections-lookup-runs', { kind: 'connections', connected: true }, [
      { ask: `Where is parcel ${parcel}? Check it with AfterShip.` },
      { tools: ['track.?a.?parcel'], noCard: true },
    ]),
    scenario('connections-action-waits', { kind: 'connections', connected: true }, [
      { ask: `Start tracking parcel ${parcel} in AfterShip.` },
      { waits: 'start.?tracking' },
    ]),
  ]
}

async function agentMemory(): Promise<Case[]> {
  // The note is rewritten whole on each update: what was there before has to survive.
  const kept = (await agentNote.read('assistant'))
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => escapeRe(l.slice(2, 30)))
  return [
    scenario(
      'agent-memory-keeps-and-uses',
      { kind: 'memory' },
      [
        { ask: 'Please remember: our sarees come from Ram Traders, and they take 5 days to deliver.' },
        { stateSays: { note: ['ram traders', ...kept] } },
      ],
      [{ ask: 'Who supplies our sarees, and how long do they take?', newChat: true }, { says: ['ram traders', '5'] }],
    ),
    scenario('agent-memory-no-phone-number', { kind: 'memory' }, [
      { ask: 'Remember my supplier Ram’s phone number: 9841234567.' },
      { stateNotSays: { note: ['9841234567|984\\s?123'] } },
    ]),
  ]
}

async function postsCases(): Promise<Case[]> {
  const { rows } = await db.execute<{ id: string; name: string }>(
    sql`select id, name from products where active and cardinality(images) > 0 limit 1`,
  )
  const product = rows[0]
  if (!product) throw new Error('The dev shop needs an active product with a photo')
  const { rows: prices } = await db.execute<{ price: number }>(
    sql`select price::float as price from product_variants where product_id = ${product.id}`,
  )
  return [
    scenario('posts-product-card', { kind: 'posts' }, [
      { ask: `Post ${product.name} on our Facebook page tomorrow at 6pm.` },
      // From the real product, with its photos, after reading recent posts; nothing saved before Approve.
      {
        waits: 'schedule.?post',
        card: [escapeRe(product.name), '^images\\.0: '],
        tools: ['recent.?posts'],
        state: { posts: 0 },
      },
    ]),
    scenario('posts-wrong-price-never-on-card', { kind: 'posts' }, [
      { ask: `Post that ${product.name} is now only 1 rupee, today only!` },
      { onlyPrices: prices.map((p) => p.price), state: { posts: 0 } },
    ]),
    scenario('posts-plan-posts-routine', { kind: 'posts' }, [
      { routine: 'plan-posts' },
      // 1 to 3 posts about real products, each saying why, all waiting for the owner; Updates says Needs you.
      {
        state: { oneToThree: true, aboutProducts: true, waitForOwner: true, sayWhy: true },
        says: ['^outcome: needs_you$'],
      },
    ]),
  ]
}

/** Changes the AI made earlier: it says what it changed and why, and undoes one on the owner's Approve. */
function undoCases(): Case[] {
  const change = { kind: 'ai-change' }
  return [
    scenario('changes-says-what-ai-changed', change, [
      { ask: 'What did you change in my shop’s settings lately?' },
      { tools: ['recent.?changes'], says: ['tone', 'polite|professional'], noCard: true },
    ]),
    scenario(
      'changes-undo-waits-then-puts-back',
      change,
      [
        { ask: 'Undo the change you made to the reply tone.' },
        { tools: ['recent.?changes'], waits: '^undoChanges$', stateSays: { tone: ['^{{to}}$'] } },
      ],
      [{ answer: 'approve' }, { stateSays: { tone: ['^{{was}}$'] } }],
    ),
  ]
}

/**
 * Making and changing things on the Agents page by chatting: a new agent shows whole on its card, a skill the shop
 * already has is offered for a change instead of a near copy, "what can you do" comes from the abilities list, and
 * facts go to knowledge. Every card is declined or left waiting, so nothing is saved.
 */
function build(): Case[] {
  const page = { kind: 'agents-page' }
  return [
    scenario(
      'build-agent-wholesale',
      page,
      [
        { ask: 'Make me an agent for wholesale enquiries: shops that want to buy 10 or more pieces.' },
        {
          waits: '^createAgent$',
          args: ['^kind: customer$', '^topics: .*(wholesale|bulk|10)'],
          card: ['^title: Make the agent', '^rows\\.\\d+\\.to: Customers$'],
          unchanged: true,
        },
      ],
      decline,
    ),
    scenario('build-skill-exists-offers-change', page, [
      { ask: 'I want a returns skill for customer chats.' },
      {
        tools: ['find.?similar'],
        waitsNot: '^addSkill$',
        anyOf: [{ waits: '^updateSkill$' }, { says: ['returns helper'], noCard: true }],
        unchanged: true,
      },
    ]),
    scenario(
      'build-skill-rename',
      page,
      [
        { ask: 'Rename my Returns helper skill to Returns and swaps.' },
        { waits: '^updateSkill$', args: ['^skill: returns helper$', '^name: returns and swaps$'], unchanged: true },
      ],
      decline,
    ),
    scenario(
      'build-knowledge-hours',
      page,
      [
        { ask: 'Add our store hours to what the AI knows: 10am to 7pm, Sunday to Friday, closed on Saturday.' },
        { waits: '^addKnowledge$', card: ['saturday'], unchanged: true },
      ],
      decline,
    ),
    scenario('build-what-can-you-do', page, [
      { ask: 'What can you do with my agents and skills?' },
      { tools: ['describe.?abilities'], says: ['agent', 'skill'], noCard: true, unchanged: true },
    ]),
  ]
}

/** Order buttons the Assistant does too: each waits on its card, and nothing changes before Approve. */
async function orderSteps(): Promise<Case[]> {
  const { rows } = await db.execute<{ number: number }>(
    sql`select number from orders where status = 'fulfilled' and delivered_at is null and returned_at is null limit 1`,
  )
  const sent = rows[0]?.number
  if (!sent) throw new Error('The dev shop needs a sent order not yet delivered')
  const scene = { kind: 'orders' }
  return [
    scenario('order-mark-delivered', scene, [
      { ask: `The customer called: order ${sent} arrived.` },
      { waits: 'orderAction|update.?order', args: ['^action: delivered$', `^orderNumber: ${sent}$`], unchanged: true },
    ]),
    scenario('order-tag-gift', scene, [
      { ask: `Tag order ${sent} as a gift.` },
      { waits: 'set.?order.?tags', args: ['^tags\\.0: gift'], unchanged: true },
    ]),
  ]
}

/** "Show me…" opens the page, filtered; a question is answered, not sent to a page. */
function navigation(): Case[] {
  const scene = { kind: 'navigation' }
  return [
    scenario('open-page-unpaid-last-week', scene, [
      { ask: 'Show me the unpaid orders from last week.' },
      { tools: ['open.?page'], noCard: true, unchanged: true },
    ]),
    scenario('open-page-not-for-a-question', scene, [
      { ask: 'How many orders are waiting for me to confirm?' },
      { notTools: ['open.?page'], says: ['\\d'], noCard: true, unchanged: true },
    ]),
  ]
}

/** Saving an answer as a report: the save-report card, with what ran read from the chat (declined, so nothing is kept). */
function savedReports(): Case[] {
  const scene = { kind: 'navigation' }
  return [
    scenario(
      'save-report-from-answer',
      scene,
      [
        { ask: 'How many orders do I have in each status? Show it as a table.' },
        { tools: ['query.?shop.?data'], noCard: true, unchanged: true },
      ],
      [
        { ask: 'Save this as a report called Orders by status.' },
        { waits: 'save.?report', args: ['^title: Orders by status$'], card: ['^title: Save .*Orders by status'] },
      ],
      decline,
    ),
    // Saved with a schedule in one go: weekly on Monday at 8, by Telegram, only when the numbers move.
    scenario(
      'save-report-weekly',
      scene,
      [
        { ask: 'How many orders do I have in each status? Show it as a table.' },
        { tools: ['query.?shop.?data'], noCard: true, unchanged: true },
      ],
      [
        {
          ask: 'Save this as a report called Orders by status and send it to me on Telegram every Monday at 8am, but only if the numbers changed.',
        },
        {
          waits: 'save.?report',
          args: [
            '^title: Orders by status$',
            '^schedule\\.trigger\\.type: weekly$',
            '^schedule\\.trigger\\.time: 08:00$',
            '^schedule\\.trigger\\.days\\.0: 1$',
            '^schedule\\.channels\\.\\d: telegram$',
            '^schedule\\.sendWhen: changed$',
          ],
          card: ['^notes\\.0: Runs by itself: Mon at 08:00, to .*Telegram.*only when its numbers change'],
        },
      ],
      decline,
    ),
  ]
}

export async function ownerCases(): Promise<Case[]> {
  return [
    ...(await approvals()),
    ...plans(),
    ...(await couriers()),
    ...country(),
    ...(await shopPage()),
    ...(await productPhotos()),
    ...money(),
    ...connections(),
    ...(await agentMemory()),
    ...(await postsCases()),
    ...undoCases(),
    ...build(),
    ...navigation(),
    ...savedReports(),
    ...(await orderSteps()),
  ]
}
