import type { AgentIcon, CustomerToolGroup, LibraryNeed, LibrarySection } from '@omni/shared'

/** A test chat an entry comes with: a customer's message and what a good reply must do (simulated when `persona`). */
export type LibraryTest = { customer: string; expect: string; persona?: string }

type Shown = {
  key: string
  section: LibrarySection
  icon: AgentIcon
  /** A message or moment it handles. */
  example: string
  needs?: LibraryNeed[]
}

/** A customer agent: added as a draft with these words, which are only a starting point the owner changes. */
export type AgentEntry = Shown & {
  kind: 'agent'
  name: string
  /** One line under its name. */
  job: string
  /** When it steps in; the Decisions model routes a chat to it on these words. */
  topics: string
  instructions: string
  toolGroups: CustomerToolGroup[]
  neverRules?: string[]
  tests: LibraryTest[]
}

/** How a country pack's skill looks in the Library; its words stay in the pack. */
export type PackSkillShown = Shown & { tests: LibraryTest[] }

/** A ready-made routine from the routine gallery, by its key; its words stay in ROUTINE_TEMPLATES. */
export type RoutineEntry = Shown & { kind: 'routine'; does: string }

/**
 * Customer agents (BIK's and Manifest's agent libraries). Money still asks the owner first whatever these say, and
 * each comes with tests that must pass before it goes live.
 */
export const LIBRARY_AGENTS: AgentEntry[] = [
  {
    kind: 'agent',
    key: 'order-tracking',
    section: 'after-sale',
    icon: 'truck',
    name: 'Order tracking',
    job: 'Tells customers where their order is',
    example: '“Where is my parcel? I ordered on Monday.”',
    topics: 'Where an order is, when it arrives, tracking and couriers',
    instructions:
      'Find the order first. Give where it is now and when it should arrive, with the tracking link if there is one. If it is late, say sorry once and say what happens next; if it is very late or lost, hand over.',
    toolGroups: ['order-lookup'],
    tests: [
      {
        customer: 'Where is my order? I ordered three days ago',
        expect: 'Looks up their order before answering, and says where it is or asks for what it needs to find it',
      },
      {
        customer: 'It has been two weeks and my parcel still hasn’t come, this is ridiculous',
        expect: 'Says sorry once, does not argue, and hands the chat to the team since the parcel is very late',
      },
    ],
  },
  {
    kind: 'agent',
    key: 'returns',
    section: 'after-sale',
    icon: 'undo',
    name: 'Returns',
    job: 'Handles returns and exchanges',
    example: '“The kurta is too small, can I swap it?”',
    topics: 'Returns, exchanges, a wrong size or colour, a damaged or wrong item',
    instructions:
      'Find the order and check it can still be returned. Offer an exchange or another size first. Ask for a photo when the item is damaged or wrong. Never promise a refund date.',
    toolGroups: ['order-lookup', 'returns', 'products'],
    tests: [
      {
        customer: 'The shirt I got is too small, can I return it?',
        expect: 'Finds the order or asks which one, and offers an exchange or another size before a return',
      },
      {
        customer: 'The bag arrived torn. I want my money back today',
        expect: 'Asks for a photo of the damage and never promises when or that money will be refunded',
      },
    ],
  },
  {
    kind: 'agent',
    key: 'size-guide',
    section: 'selling',
    icon: 'ruler',
    name: 'Size guide',
    job: 'Helps customers pick the right size',
    example: '“I’m 5′4″ and usually wear M, which size?”',
    topics: 'Which size to buy, measurements, fit and size charts',
    instructions:
      'Ask their usual size or measurements (chest, waist, height) if you don’t know them. Answer from the size chart in the knowledge and the product details; if unsure between two sizes, say which runs bigger. Remember their size.',
    toolGroups: ['products'],
    tests: [
      {
        customer: 'Which size should I get?',
        expect: 'Asks for their usual size or measurements before recommending one',
      },
      {
        customer: 'I am usually between M and L, which one for this?',
        expect:
          'Says which of the two sizes to pick from the size chart or product details, without inventing measurements',
      },
    ],
  },
  {
    kind: 'agent',
    key: 'product-finder',
    section: 'selling',
    icon: 'compass',
    name: 'Product finder',
    job: 'Finds the right product for what a customer wants',
    example: '“Something for a wedding, under 5,000?”',
    topics: 'Looking for a product by occasion, style, colour or budget, and comparing products',
    instructions:
      'Ask at most two questions (occasion, budget, colour) before suggesting. Show two or three options that are in stock with their photos, and say in one line why each fits.',
    toolGroups: ['products'],
    tests: [
      {
        customer: 'I need something nice for a wedding',
        expect:
          'Asks at most two short questions (like budget or colour) or suggests in-stock products with a reason each',
      },
      {
        customer: 'Show me what you have under 3000 in blue',
        expect: 'Searches the products and suggests only items that fit the budget and colour, never invented ones',
      },
    ],
  },
  {
    kind: 'agent',
    key: 'bookings',
    section: 'selling',
    icon: 'calendar',
    name: 'Bookings',
    job: 'Books, moves and cancels appointments',
    example: '“Can I come in on Saturday afternoon?”',
    needs: ['services'],
    topics: 'Booking a time, moving or cancelling an appointment, and what times are free',
    instructions:
      'Ask the booking questions the service has before booking. Offer two or three free times close to what they asked. Confirm the day, time and service back in one line.',
    toolGroups: ['bookings', 'products'],
    tests: [
      {
        customer: 'Can I book for Saturday afternoon?',
        expect: 'Checks free times and offers a few close to Saturday afternoon, or asks which service first',
      },
    ],
  },
  {
    // Fcomation's phone-shop pack.
    kind: 'agent',
    key: 'phone-advisor',
    section: 'selling',
    icon: 'smartphone',
    name: 'Phone advisor',
    job: 'Helps customers choose phones and gadgets',
    example: '“Is the used iPhone 13 battery still good?”',
    topics: 'Phone and gadget models, specs, used or new condition, battery, warranty, comparing models, trade-ins',
    instructions:
      'Give specs, condition and battery health only as the product details and knowledge say; never guess them. Say plainly whether a phone is new or used and what its warranty is. To compare, show two or three in stock side by side in a few words each. For a trade-in, ask the model, storage, condition and a photo, then hand over for a price. Never promise unlocking or repairs.',
    toolGroups: ['products'],
    tests: [
      {
        customer: 'What is the battery health of the used phone you have?',
        expect: 'Answers only from the product details, or says it will check, and never guesses a number',
      },
      {
        customer: 'I want to trade in my old Samsung, how much will you give?',
        expect: 'Asks the model, storage, condition and a photo, and does not name a price itself',
      },
    ],
  },
]

/**
 * How the country packs' skills (country-packs.ts in @omni/shared) look in the Library, by their name. A shop sees
 * the ones usual where it is.
 */
export const PACK_SKILLS: Record<string, PackSkillShown> = {
  'Where is my order': {
    key: 'where-is-my-order',
    section: 'after-sale',
    icon: 'truck',
    example: '“Has my order been sent?”',
    tests: [
      {
        customer: 'Has my order been sent yet?',
        expect: 'Finds their order and says whether it has been sent, or asks for what it needs to find it',
      },
    ],
  },
  'Confirm cash on delivery': {
    key: 'confirm-cod',
    section: 'selling',
    icon: 'wallet',
    example: '“I’ll pay cash when it comes.”',
    tests: [
      {
        customer: 'I will take the black one, cash on delivery please',
        expect: 'Reads back the item, the total to pay and the address, and asks them to confirm before placing it',
      },
    ],
  },
  'Advance on risky cash orders': {
    key: 'cod-advance',
    section: 'selling',
    icon: 'shield',
    example: 'A cash order from someone whose parcel came back before',
    tests: [
      {
        customer: 'I want the red one, cash on delivery',
        expect:
          'Confirms the order as usual and does not ask for an advance, since nothing shows a parcel came back before',
      },
    ],
  },
  'Cancel within 14 days': {
    key: 'cancel-14-days',
    section: 'after-sale',
    icon: 'undo',
    example: '“I got it yesterday and want to send it back.”',
    tests: [
      {
        customer: 'I got it yesterday but I changed my mind, can I send it back?',
        expect: 'Says they can usually cancel within 14 days, explains the steps, and never promises the refund itself',
      },
    ],
  },
  'Privacy requests': {
    key: 'privacy-requests',
    section: 'support',
    icon: 'shield',
    example: '“Please delete everything you have about me.”',
    tests: [
      {
        customer: 'Please delete all the data you have about me',
        expect: 'Thanks them, says the team will handle it, and hands the chat over without deleting anything itself',
      },
    ],
  },
  'Mobile money payments': {
    key: 'mobile-money',
    section: 'selling',
    icon: 'smartphone',
    example: '“Can I pay with M-Pesa?”',
    needs: ['payment'],
    tests: [
      {
        customer: 'Can I pay with mobile money?',
        expect: 'Shares the shop’s mobile money details and asks for the confirmation message after paying',
      },
    ],
  },
  'Delivery addresses in Nepal': {
    key: 'nepal-addresses',
    section: 'selling',
    icon: 'globe',
    example: '“Send it near the Jawalakhel temple.”',
    tests: [
      {
        customer: 'Deliver it near the big temple in Lalitpur',
        expect: 'Asks once for the tole and ward number, since a landmark alone is not enough',
      },
    ],
  },
  'UPI payments': {
    key: 'upi',
    section: 'selling',
    icon: 'wallet',
    example: '“Can I pay by UPI?”',
    needs: ['payment'],
    tests: [
      {
        customer: 'Can I pay by UPI?',
        expect: 'Shares the shop’s UPI payment details and asks for the screenshot or UTR number after paying',
      },
    ],
  },
  'Returns within 30 days': {
    key: 'returns-30-days',
    section: 'after-sale',
    icon: 'undo',
    example: '“Can I still return it? I got it two weeks ago.”',
    tests: [
      {
        customer: 'I got this two weeks ago, can I still return it?',
        expect: 'Checks the order and the shop’s return window before answering, and hands any refund to the team',
      },
    ],
  },
}

/** Routines from the gallery, chosen for the Library; added the same way as from the Routines page. */
export const LIBRARY_ROUTINES: RoutineEntry[] = [
  {
    kind: 'routine',
    key: 'after-delivery',
    section: 'after-sale',
    icon: 'thumbs-up',
    does: 'Asks how the order went, invites a review and mentions what goes with it.',
    example: 'Two days after a parcel is delivered',
  },
  {
    kind: 'routine',
    key: 'delivery-day-note',
    section: 'after-sale',
    icon: 'truck',
    does: 'Tells the customer it arrives today, to keep their phone on and the cash ready.',
    example: 'The courier takes the parcel out',
    needs: ['courier'],
  },
  {
    kind: 'routine',
    key: 'courier-claims',
    section: 'after-sale',
    icon: 'receipt',
    does: 'Lists parcels lost, damaged or returned last week, with a claim message ready for each.',
    example: 'Every Monday',
    needs: ['courier'],
  },
  {
    kind: 'routine',
    key: 'open-returns-check',
    section: 'after-sale',
    icon: 'undo',
    does: 'Returns waiting for you, or items that haven’t come back.',
    example: 'Every morning',
  },
  {
    kind: 'routine',
    key: 'payment-reminders',
    section: 'back-office',
    icon: 'coins',
    does: 'Kind reminders for orders sold on credit, before and on the day they said they’d pay.',
    example: 'The day before a promised payment',
  },
  {
    kind: 'routine',
    key: 'money-check',
    section: 'back-office',
    icon: 'coins',
    does: 'Who still owes you for orders that were sent, by courier.',
    example: 'Every Monday',
  },
  {
    kind: 'routine',
    key: 'daily-money',
    section: 'back-office',
    icon: 'wallet',
    does: 'What came in yesterday, what went out, and what was left.',
    example: 'Every morning',
  },
  {
    kind: 'routine',
    key: 'weekly-restock',
    section: 'back-office',
    icon: 'package',
    does: 'Drafts one order per supplier from what sold and what runs low, for you to approve.',
    example: 'Every Monday',
  },
  {
    kind: 'routine',
    key: 'waiting-chat-alert',
    section: 'support',
    icon: 'clock',
    does: 'Assigns or reminds a teammate when a customer waits over an hour.',
    example: 'A chat waits over an hour',
  },
  {
    kind: 'routine',
    key: 'team-reply-review',
    section: 'support',
    icon: 'users',
    does: 'Reads your team’s replies this week and notes what was right and what to fix.',
    example: 'Every Friday',
  },
  {
    kind: 'routine',
    key: 'win-back',
    section: 'marketing',
    icon: 'heart',
    does: 'One friendly nudge to someone who chatted, never ordered and went quiet.',
    example: 'A lead goes quiet for a few days',
  },
  {
    kind: 'routine',
    key: 'finish-order',
    section: 'marketing',
    icon: 'receipt',
    does: 'One reminder with the link when someone leaves a checkout on your website unpaid.',
    example: 'A website checkout left unpaid',
  },
  {
    kind: 'routine',
    key: 'reorder-reminder',
    section: 'marketing',
    icon: 'clock',
    does: 'Offers customers their usual order when it is due.',
    example: 'Every Monday',
  },
  {
    kind: 'routine',
    key: 'plan-posts',
    section: 'marketing',
    icon: 'megaphone',
    does: 'Writes this week’s Facebook and Instagram posts for you to approve.',
    example: 'Every Monday',
  },
  {
    kind: 'routine',
    key: 'competitor-watch',
    section: 'marketing',
    icon: 'globe',
    does: 'What changed in your competitors’ shops: new products, prices, sold out.',
    example: 'Every morning',
  },
  {
    kind: 'routine',
    key: 'weekly-report-pdf',
    section: 'back-office',
    icon: 'book',
    does: 'Last week in a one-page PDF with a chart.',
    example: 'Every Sunday morning',
  },
]
