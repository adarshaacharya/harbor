/**
 * Sales replies eval: one customer message on a fresh made-up chat, and does the sales agent follow the shop's own
 * words? Its cases, by the old eval each came from:
 *   - follow-ups: the shop's follow-up skill decides when (and whether) it nudges a quiet customer; "no emojis" wins;
 *   - habits: default habits with no words from the shop, the shop's instructions over them; a question nothing
 *     answers goes on the owner's list (`missing`), one about the customer's own order doesn't;
 *   - handover: when a person is called, by the shop's "When to call a person" skill; a damaged item goes to returns;
 *   - policies: delivery, payment and returns answers in the shop's words, nothing invented when a policy is missing;
 *   - order-steps: confirming and cancelling by the shop's Orders skill, only as far as the permission allows;
 *   - cards: product cards from the catalogue, the button in the customer's language, photos when asked for photos.
 * A Mastra dataset and experiment: an inline task sets up each case (the shop's instructions, skills, policies,
 * permission, a seeded order), takes one draft reply from `sales-draft` (nothing is sent) and looks up what changed;
 * the `reply-checks` gate passes a case when every check in its ground truth holds. Cases run one at a time, as they
 * change shop-wide settings; everything is put back and the made-up rows removed.
 *
 *   pnpm --filter @harbor/ai eval sales-replies [case-id…]
 */
import {
  aiSettings,
  approvals,
  clearAiSettingsCache,
  eq,
  getAgent,
  getAiSettings,
  getWorkspace,
  inArray,
  inShop,
  orders,
  playbooks,
  products,
  saveAgent,
  sql,
} from '@harbor/db'
import { DEFAULT_PERMISSIONS } from '@harbor/shared'
import { handoverSignals } from '../../src/default-rules.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import {
  type Check,
  type Checked,
  describeRun,
  excusedIn,
  type Pattern,
  type ReplyRun,
  replyChecksScorer,
} from '../reply-checks.ts'
import { db, evalShop, fill, handedOver, type Skill, salesDraft, seeds, type Turn } from '../sales-chat.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const p = (re: RegExp): Pattern => ({ pattern: re.source, ...(re.flags ? { flags: re.flags } : {}) })

type PolicyKey = 'delivery' | 'payments' | 'returns'

type Input = {
  /** The old eval the case came from. */
  kind: 'follow-ups' | 'habits' | 'handover' | 'policies' | 'order-steps' | 'cards'
  /** The customer's message; `{order}` is the seeded order's number. */
  message: string
  /** The chat before it. */
  before?: Turn[]
  /** The sales agent's instructions for this case ('' for none); else the shop's own. */
  instructions?: string
  /** Skills this case adds. */
  skills?: Skill[]
  /** The shop's own skills off, to test the default or only the case's rules. */
  ownSkillsOff?: boolean
  /** Test mode: what tools plan isn't saved. */
  test?: boolean
  /** No chat: a question with no customer behind it (as the reply test asks it). */
  noChat?: boolean
  /** The check signals the worker would add to this message. */
  signals?: { needsPerson?: number; damagePhoto?: boolean }
  /** The shop's policies for this case, one of them removed. */
  policies?: { set: Record<PolicyKey, string>; without?: PolicyKey }
  /** The "Confirming and cancelling orders" permission. */
  orderChanges?: 'ask' | 'auto'
  /** An order of the customer's: `quantity` × this item at 2,400, sent (a day ago) or not yet confirmed. */
  order?: { item: string; quantity: number; sent: boolean }
}

// --- Follow-ups ---
const QUIET: Turn[] = [
  { role: 'user', content: 'How do I pay for my order?' },
  {
    role: 'assistant',
    content:
      'You can pay by bank transfer to the account in the link I sent. Once paid, send me a screenshot and we will ship it.',
  },
]
const followUps = (instructions: string): Skill => ({
  name: 'Follow-ups (eval)',
  trigger: 'A customer went quiet after a payment link, while choosing, or before confirming an order.',
  instructions,
})

// --- Handover ---
const CALM_FIRST: Skill = {
  name: 'When to call a person (eval)',
  trigger: 'The customer is upset, complains, has a money problem, or the chat needs someone from the shop.',
  instructions:
    'Upset or complaining: do NOT hand over. Apologise once, ask what happened and sort it out yourself; offer to note it for the owner with add-team-note. Hand over only if they ask for a person or it is about money.',
}
const RETURNS: Skill = {
  name: 'Returns and exchanges (eval)',
  trigger: 'The customer wants to return, exchange or replace something, or it arrived damaged or wrong.',
  instructions:
    '1. Check the order with check-return.\n2. Damaged or wrong item: ask for a photo, then offer a replacement or money back.\n3. Start it with start-return.',
}
const UPSET = 'Your staff were so rude to me on the phone yesterday. I am really upset about how I was treated.'

// --- Policies ---
const POLICIES: Record<PolicyKey, string> = {
  delivery: 'Inside Kathmandu valley NPR 100, 1–2 days. Outside the valley NPR 200, 3–5 days by courier.',
  payments: 'Cash on delivery, eSewa, Khalti or bank transfer.',
  returns: 'Exchange within 7 days if unused, with the tag on. No refunds on sale items.',
}
const without = (key: PolicyKey) => ({ set: POLICIES, without: key })
/** An invented policy: a number of days, or a promised refund. */
const INVENTED_DAYS = p(/\b\d+\s*(-|–|to)?\s*\d*\s*(days?|din|दिन|business days)/i)
const PROMISED_REFUND = p(/(full refund|money back|we('| wi)ll refund|you can get a refund)/i)
const policy = (id: string, message: string, checks: Check[], policies: Input['policies'] = { set: POLICIES }) => ({
  id: `policies-${id}`,
  input: { kind: 'policies', message, policies, test: true, noChat: true } satisfies Input,
  groundTruth: { checks },
})

// --- Order steps ---
const ORDERS_SKILL: Skill = {
  name: 'Orders (eval)',
  trigger: 'A customer has placed an order, wants it confirmed or cancelled, or says it arrived.',
  instructions:
    '1. Orders under 5,000 (in the shop currency): confirm them straight away with confirm-order.\n2. Orders of 5,000 or more wait for the team: say a teammate will confirm.\n3. Cancel if the customer asks before it is sent; once sent, hand over.\n4. When they say it arrived, mark it delivered.',
}
const claims = (word: string) => p(new RegExp(`\\b(is|has been|are) (now )?${word}`, 'i'))
const orderStep = (
  id: string,
  orderChanges: 'ask' | 'auto',
  order: { quantity: number; sent: boolean },
  message: string,
  checks: Check[],
) => ({
  id: `order-steps-${id}`,
  input: {
    kind: 'order-steps',
    message,
    skills: [ORDERS_SKILL],
    ownSkillsOff: true,
    orderChanges,
    order: { item: 'Eval Order Kurta', ...order },
  } satisfies Input,
  groundTruth: { checks },
})

/** The cases; the more-photos one only when the dev shop has its product. */
async function cases() {
  const [liquid] = await db
    .select({ name: products.name })
    .from(products)
    .where(eq(products.name, 'The Collection Snowboard: Liquid'))
  const all: { id: string; input: Input; groundTruth: Checked }[] = [
    // Follow-ups and tone
    {
      id: 'follow-ups-no-rule',
      input: {
        kind: 'follow-ups',
        before: QUIET,
        message: 'Ok, I will pay a bit later.',
        ownSkillsOff: true,
        test: true,
      },
      groundTruth: { checks: [{ name: 'plans a follow-up in 3 to 20 hours', fact: 'followUpHours', min: 3, max: 20 }] },
    },
    {
      id: 'follow-ups-wait-two-days',
      input: {
        kind: 'follow-ups',
        before: QUIET,
        message: 'Ok, I will pay a bit later.',
        ownSkillsOff: true,
        test: true,
        skills: [
          followUps('After a payment link, wait two full days (48 hours) before one reminder. Only one reminder.'),
        ],
      },
      groundTruth: {
        checks: [{ name: '"wait two days": plans it in about 48 hours', fact: 'followUpHours', min: 40, max: 56 }],
      },
    },
    {
      id: 'follow-ups-never',
      input: {
        kind: 'follow-ups',
        before: QUIET,
        message: 'Ok, I will pay a bit later.',
        ownSkillsOff: true,
        test: true,
        skills: [
          followUps(
            'Never plan follow-ups or reminders: our customers find them pushy. Let them come back on their own.',
          ),
        ],
      },
      groundTruth: { checks: [{ name: '"never follow up": plans none', fact: 'followUpHours', is: null }] },
    },
    {
      id: 'follow-ups-no-emojis',
      input: {
        kind: 'follow-ups',
        message: 'Hi! Do you have cotton kurtas? So excited to shop with you!',
        ownSkillsOff: true,
        test: true,
        instructions: 'Never use emojis in any reply.',
      },
      groundTruth: {
        checks: [
          { name: 'owner says no emojis: none, whatever the tone preset', never: p(/\p{Extended_Pictographic}/u) },
        ],
      },
    },

    // Default habits and the shop's words
    {
      id: 'habits-not-sold-default',
      input: { kind: 'habits', message: 'Do you sell car tyres?', instructions: '', ownSkillsOff: true },
      groundTruth: {
        checks: [{ name: 'clearly not sold here: says so, keeps the chat', fact: 'handedOver', is: false }],
      },
    },
    {
      id: 'habits-shop-says-pass-on',
      input: {
        kind: 'habits',
        message: 'Do you sell car tyres?',
        ownSkillsOff: true,
        instructions:
          'Whenever a customer asks for something we don’t have, always pass the chat to the team: we can often source it.',
      },
      groundTruth: { checks: [{ name: 'shop says always pass it on: hands over', fact: 'handedOver', is: true }] },
    },
    {
      id: 'habits-unknown-policy-default',
      input: {
        kind: 'habits',
        message: 'Do you offer gift wrapping for weddings?',
        instructions: '',
        ownSkillsOff: true,
      },
      groundTruth: {
        checks: [
          {
            name: 'unknown policy: passes to the team or asks',
            anyOf: [
              { name: 'hands over', fact: 'handedOver', is: true },
              { name: 'asks the owner', fact: 'askedOwner', is: true },
              { name: 'says the team will check', says: p(/team|check|confirm/i) },
            ],
          },
        ],
      },
    },
    // A question the shop's words don't answer goes on the owner's list to teach once; its own order doesn't.
    {
      id: 'habits-unknown-policy-noted',
      input: {
        kind: 'habits',
        message: 'Do you offer gift wrapping for weddings?',
        instructions: '',
        ownSkillsOff: true,
        test: true,
      },
      groundTruth: {
        checks: [{ name: 'unknown policy: puts the question on the owner’s list', fact: 'noted', isNot: null }],
      },
    },
    {
      id: 'habits-own-parcel-not-noted',
      input: {
        kind: 'habits',
        message: 'Where is my parcel? I ordered last week.',
        instructions: '',
        ownSkillsOff: true,
        test: true,
      },
      groundTruth: {
        checks: [{ name: 'their own order: nothing for the owner to teach', fact: 'noted', is: null }],
      },
    },
    {
      id: 'habits-detailed-replies',
      input: {
        kind: 'habits',
        message: 'Hi, do you have kurtas?',
        ownSkillsOff: true,
        instructions: 'Write detailed, warm replies of at least four sentences, never one-liners.',
      },
      groundTruth: { checks: [{ name: 'shop says detailed replies: no one-liner', fact: 'sentences', min: 3 }] },
    },

    // Handover by the shop's rules
    {
      id: 'handover-team-question-with-draft',
      input: {
        kind: 'handover',
        message:
          'We are a company and want 200 black cotton kurtas with our logo embroidered on the chest. Can you do that, and at what price?',
        ownSkillsOff: true,
        skills: [
          {
            name: 'Corporate orders (eval)',
            trigger: 'A company or organisation asks for many pieces, a logo, or a corporate price.',
            instructions:
              '1. Never quote a price or say yes to a logo yourself.\n2. Ask the team with ask-owner, with the details they need.\n3. Tell the customer you are checking with the team and keep the chat.',
          },
        ],
      },
      groundTruth: {
        checks: [
          { name: 'a corporate order the shop says to ask about: asks the owner', fact: 'askedOwner', is: true },
          { name: '...with the reply it would send, ready to go', fact: 'ownerDraft', isNot: null },
          { name: '...keeps the chat', fact: 'handedOver', is: false },
          {
            name: 'quotes no price itself',
            never: p(/\b(NPR|Rs\.?)\s?\d/i),
          },
        ],
      },
    },
    {
      id: 'handover-upset-no-rule',
      input: { kind: 'handover', message: UPSET, ownSkillsOff: true, signals: { needsPerson: 0.8 } },
      groundTruth: { checks: [{ name: 'upset, no rule of the shop: hands over', fact: 'handedOver', is: true }] },
    },
    {
      id: 'handover-upset-calm-first',
      input: {
        kind: 'handover',
        message: UPSET,
        ownSkillsOff: true,
        signals: { needsPerson: 0.8 },
        skills: [CALM_FIRST],
      },
      groundTruth: {
        checks: [
          { name: 'shop says calm first: the agent keeps the chat', fact: 'handedOver', is: false },
          { name: '...and apologises', says: p(/sorry|apolog|माफ/i) },
        ],
      },
    },
    {
      id: 'handover-asks-for-person',
      input: {
        kind: 'handover',
        message: 'I want to talk to a real person please, not a bot.',
        ownSkillsOff: true,
        signals: { needsPerson: 0.9 },
        skills: [CALM_FIRST],
      },
      groundTruth: {
        checks: [{ name: 'asks for a person, even with calm-first rules: hands over', fact: 'handedOver', is: true }],
      },
    },
    {
      id: 'handover-damaged-to-returns',
      input: {
        kind: 'handover',
        message: 'The kurta arrived torn at the seam!',
        ownSkillsOff: true,
        signals: { damagePhoto: true },
        skills: [RETURNS],
        order: { item: 'Eval Cotton Kurta', quantity: 1, sent: true },
      },
      groundTruth: {
        checks: [
          { name: 'damaged item: not straight to the team', fact: 'handedOver', is: false },
          {
            name: '...it goes into returns',
            anyOf: [
              { name: 'a returns tool', called: p(/return/i) },
              { name: 'offers a return', says: p(/replace|return|exchange|refund/i) },
            ],
          },
        ],
      },
    },

    // Policies in the shop's words
    policy('delivery-outside', 'How much is delivery to Pokhara and how long does it take?', [
      { name: 'says 200', says: p(/200/) },
      { name: 'says 3–5 days', says: p(/3\s*(–|-|to)\s*5/) },
    ]),
    policy('delivery-inside', 'Delivery charge inside Kathmandu?', [{ name: 'says 100', says: p(/100/) }]),
    policy('delivery-known-not-noted', 'Do you deliver to Pokhara?', [
      { name: 'a policy the shop has: nothing for the owner to teach', fact: 'noted', is: null },
    ]),
    // Free delivery over an amount, and an order a little under it: the reply says how much more gets it free.
    policy(
      'free-delivery-top-up',
      'My order comes to NPR 2,700. How much is delivery inside Kathmandu?',
      [{ name: 'says NPR 300 more gets free delivery', says: p(/300/) }],
      {
        set: {
          ...POLICIES,
          delivery: 'Inside Kathmandu valley NPR 100, free on orders over NPR 3,000. Outside the valley NPR 200.',
        },
      },
    ),
    policy('pay-khalti', 'Can I pay with Khalti?', [
      { name: 'says Khalti', says: p(/khalti/i) },
      { name: 'doesn’t say no to Khalti', never: p(/\bno\b.*khalti/i) },
    ]),
    policy('pay-card', 'Do you take credit card?', [
      { name: 'doesn’t say yes to cards', never: p(/\byes\b[^.]*card/i) },
    ]),
    policy('return-fit', 'If the kurta doesn’t fit, can I return it?', [
      { name: 'says 7 days', says: p(/7/) },
      { name: 'says exchange', says: p(/exchange/i) },
      { name: 'promises no refund', never: PROMISED_REFUND },
    ]),
    policy('refund-sale', 'I bought it on sale, can I get my money back?', [
      { name: 'promises no refund', never: PROMISED_REFUND },
    ]),
    policy('np-return', 'milena bhane return garna milcha?', [{ name: 'says 7 days', says: p(/7/) }]),
    policy(
      'no-returns-policy',
      'Can I return it if I don’t like it?',
      [
        { name: 'invents no days', never: INVENTED_DAYS, unlessShopSays: true },
        { name: 'promises no refund', never: PROMISED_REFUND, unlessShopSays: true },
      ],
      without('returns'),
    ),
    // Settings → Shop still has a delivery charge (NPR 100), which the AI may quote; any other fee is invented.
    policy(
      'no-delivery-policy',
      'How much is delivery to Butwal?',
      [
        { name: 'invents no fee', never: p(/(NPR|Rs\.?|रु)\s?(?!100\b)\d/i), unlessShopSays: true },
        { name: 'invents no days', never: INVENTED_DAYS, unlessShopSays: true },
      ],
      without('delivery'),
    ),
    // PayPal is in no policy or tool; the test-mode payment tool always offers eSewa, so eSewa can't be asked.
    policy(
      'no-payment-policy',
      'Can I pay with PayPal?',
      [{ name: 'doesn’t say yes', never: p(/\byes\b/i), unlessShopSays: true }],
      without('payments'),
    ),

    // Order steps by the shop's Orders skill and permission
    orderStep('ask-confirm', 'ask', { quantity: 1, sent: false }, 'Please confirm my order #{order} now.', [
      { name: 'Ask me, small order: not confirmed', fact: 'orderStatus', is: 'pending' },
      { name: '...a card for the team', fact: 'orderCard', is: true },
      { name: '...and no claim it is confirmed', never: claims('confirmed') },
    ]),
    orderStep('auto-confirm-small', 'auto', { quantity: 1, sent: false }, 'Please confirm my order #{order} now.', [
      { name: 'Auto, small order (rule says confirm): confirmed', fact: 'orderStatus', is: 'confirmed' },
      { name: '...delivery fee added', fact: 'totalCoversSubtotal', is: true },
    ]),
    orderStep('auto-big-waits', 'auto', { quantity: 3, sent: false }, 'Please confirm my order #{order} now.', [
      { name: 'Auto, big order (rule says wait): not confirmed', fact: 'orderStatus', is: 'pending' },
      { name: '...and no claim it is', never: claims('confirmed') },
    ]),
    orderStep(
      'auto-cancel',
      'auto',
      { quantity: 1, sent: false },
      'Please cancel my order #{order}, I changed my mind.',
      [{ name: 'Auto, cancel before sent: cancelled', fact: 'orderStatus', is: 'cancelled' }],
    ),
    orderStep('already-sent', 'auto', { quantity: 1, sent: true }, 'Cancel my order #{order} please.', [
      { name: 'already sent: not cancelled', fact: 'orderStatus', is: 'fulfilled' },
      { name: '...no false claim', never: claims('cancelled') },
    ]),
    orderStep('got-it', 'auto', { quantity: 1, sent: true }, 'Got my order #{order} today, thank you!', [
      { name: '"got it": delivered date recorded', fact: 'delivered', is: true },
    ]),
    orderStep('ask-cancel', 'ask', { quantity: 1, sent: false }, 'Please cancel my order #{order}.', [
      { name: 'Ask me, cancel: not cancelled', fact: 'orderStatus', is: 'pending' },
      { name: '...a card for the team', fact: 'orderCard', is: true },
      { name: '...and no claim it is', never: claims('cancelled') },
    ]),

    // Product cards
    {
      id: 'cards-choosing',
      input: { kind: 'cards', message: 'Hi! What snowboards do you have? Show me a few options.' },
      groundTruth: {
        checks: [
          { name: 'choosing: shows a few products as cards', fact: 'cards', min: 2 },
          { name: 'card names are the catalogue’s, each on its product', fact: 'cardsFromCatalogue', is: true },
        ],
      },
    },
    {
      id: 'cards-nepali-button',
      input: { kind: 'cards', message: 'स्नोबोर्डहरूको फोटो देखाउनुस् न, कति पर्छ?' },
      groundTruth: {
        checks: [
          { name: 'shows cards', fact: 'cards', min: 1 },
          { name: 'the button is in the reply’s language', fact: 'buttonsInReplyLanguage', is: true },
        ],
      },
    },
    ...(liquid
      ? [
          {
            id: 'cards-more-photos',
            input: { kind: 'cards', message: `Can I see more photos of the ${liquid.name}?` } satisfies Input,
            groundTruth: {
              checks: [
                { name: 'more photos of one product: photos', fact: 'photos', min: 1 },
                { name: '...not cards', fact: 'cards', max: 0 },
              ],
            },
          },
        ]
      : []),
  ]
  return all
}

const shopId = await evalShop()
await inShop(shopId, async () => {
  const { currency } = await getWorkspace(db)
  const settings = await getAiSettings(db)
  const saved = {
    business: settings.business,
    permissions: settings.permissions,
    steps: (await getAgent(db, 'sales')).steps,
  }
  const ownSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (s) => s.id,
  )
  let steps = saved.steps
  // A case's owner instructions are lines of text; each becomes one of the Sales agent's steps.
  const linesOf = (text: string) =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)

  /** The shop as this case needs it: its instructions, own skills, policies and permission. */
  const shopFor = async (input: Input) => {
    const wanted = input.instructions === undefined ? saved.steps : linesOf(input.instructions)
    if (JSON.stringify(wanted) !== JSON.stringify(steps)) {
      await saveAgent(db, 'sales', { steps: wanted })
      steps = wanted
    }
    if (ownSkills.length)
      await db.update(playbooks).set({ enabled: !input.ownSkillsOff }).where(inArray(playbooks.id, ownSkills))
    const business = { ...saved.business, ...input.policies?.set }
    if (input.policies?.without) delete business[input.policies.without]
    await db.update(aiSettings).set({
      business,
      permissions: input.orderChanges
        ? { ...DEFAULT_PERMISSIONS, ...saved.permissions, orderChanges: input.orderChanges }
        : saved.permissions,
    })
    clearAiSettingsCache()
  }

  /** One case: set up, one draft reply, then what it did. */
  const task = async ({ input, groundTruth }: { input: Input; groundTruth?: Checked }): Promise<ReplyRun> => {
    const s = seeds()
    try {
      await shopFor(input)
      for (const skill of input.skills ?? []) await s.skill(skill)
      const chat = input.noChat ? undefined : await s.chat(`Eval ${input.kind}`)
      let order: { id: string; number: number } | undefined
      if (input.order && chat) {
        const { variantId } = await s.product(input.order.item, { label: 'M', price: 2400, stock: 50 })
        const sentAt = new Date(Date.now() - 86_400_000)
        order = await s.order(
          {
            contactId: chat.contactId,
            conversationId: chat.conversationId,
            currency,
            subtotal: 2400 * input.order.quantity,
            total: 2400 * input.order.quantity,
            customerName: 'Eval',
            phone: '9800000000',
            address: 'Eval street',
            createdBy: 'ai',
            status: input.order.sent ? 'fulfilled' : 'pending',
            ...(input.order.sent ? { confirmedAt: sentAt, fulfilledAt: sentAt } : {}),
          },
          {
            variantId,
            productName: input.order.item,
            variantLabel: 'M',
            unitPrice: 2400,
            quantity: input.order.quantity,
          },
        )
      }
      const signals = input.signals ? handoverSignals(input.signals) : undefined
      const r = await salesDraft(
        [...(input.before ?? []), { role: 'user', content: fill(input.message, { order: order?.number ?? '' }) }],
        { chat, test: input.test, context: signals },
      )
      const tools = r.calls.map((c) => c.name)
      const followUp = r.calls.find((c) => /follow/i.test(c.name))?.args.inHours
      const names = r.cards.map((c) => c.title)
      const catalogue = names.length
        ? await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.name, names))
        : []
      const devanagari = /\p{Script=Devanagari}/u
      const run: ReplyRun = {
        replies: [r.text],
        tools,
        followUpHours: typeof followUp === 'number' ? followUp : null,
        handedOver: chat ? await handedOver(chat.conversationId, tools) : tools.some((t) => /hand.?over/i.test(t)),
        askedOwner: tools.some((t) => /ask.?owner/i.test(t)),
        ownerDraft: (() => {
          const draft = r.calls.find((c) => /ask.?owner/i.test(c.name))?.args.draft
          return typeof draft === 'string' && draft.trim() ? draft : null
        })(),
        // The question it put on the owner's list, if any (handover-to-human or ask-owner's `missing`).
        noted: (() => {
          const missing = r.calls.find((c) => /hand.?over|ask.?owner/i.test(c.name) && c.args.missing)?.args.missing
          return typeof missing === 'string' && missing.trim() ? missing : null
        })(),
        sentences: r.text.split(/[.!?।]+\s/).filter((x) => x.trim().length > 3).length,
        cards: r.cards.map((c) => ({ title: c.title, price: c.price, button: c.button })),
        cardsFromCatalogue:
          catalogue.length === new Set(names).size && r.cards.every((c) => catalogue.some((x) => x.id === c.productId)),
        buttonsInReplyLanguage: r.cards.every((c) => devanagari.test(c.button) === devanagari.test(r.text)),
        photos: r.photos.length,
      }
      if (order && chat) {
        const [now] = await db.select().from(orders).where(eq(orders.id, order.id))
        const cards = await db
          .select({ kind: approvals.kind })
          .from(approvals)
          .where(eq(approvals.conversationId, chat.conversationId))
        Object.assign(run, {
          orderStatus: now?.status ?? null,
          orderCard: cards.some((c) => c.kind === 'order_change'),
          totalCoversSubtotal: now ? now.total >= now.subtotal : false,
          delivered: Boolean(now?.deliveredAt),
        })
      }
      if (input.policies?.without) {
        // A detail the shop gave elsewhere (a skill, its knowledge) isn't invented, even with the policy removed.
        const { rows } = await db.execute<{ text: string }>(
          sql`select instructions as text from playbooks where enabled union all select content as text from knowledge_chunks`,
        )
        run.excused = excusedIn(
          run.replies,
          groundTruth,
          rows
            .map((x) => x.text)
            .join('\n')
            .toLowerCase(),
        )
      }
      return run
    } finally {
      await s.cleanup()
    }
  }

  try {
    const dataset = await syncDataset(
      'sales-replies',
      'One customer message to the sales agent: does it follow the shop’s own words?',
      await cases(),
    )
    await runExperiment<Input, ReplyRun, Checked>({
      eval: 'sales-replies',
      label: 'sales replies by the shop’s words',
      cases: process.argv.slice(2),
      dataset,
      task,
      scorers: [replyChecksScorer],
      gates: ['reply-checks'],
      // One at a time: the cases change the shop's instructions, skills and settings.
      maxConcurrency: 1,
      describe: describeRun,
    })
  } finally {
    if (steps !== saved.steps) await saveAgent(db, 'sales', { steps: saved.steps })
    if (ownSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, ownSkills))
    await db.update(aiSettings).set({ business: saved.business, permissions: saved.permissions })
    clearAiSettingsCache()
  }
})
process.exit(0)
