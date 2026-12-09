import type { AgentIcon, CustomerToolGroup, LibraryNeed, LibrarySection } from '@harbor/shared'

/** A test chat an entry comes with: a customer's message and what a good reply must do (simulated when `persona`). */
export type LibraryTest = { customer: string; expect: string; persona?: string }

type Shown = {
  key: string
  section: LibrarySection
  icon: AgentIcon
  /** A message or moment it handles. */
  example: string
  /** For a customer message: what the AI did, in one grey line, and its reply (Manifest's example chats). */
  did?: string
  reply?: string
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
  /** The steps it follows, one line each. */
  steps: string[]
  /** When it hands the chat to the team. */
  handOver?: string[]
  toolGroups: CustomerToolGroup[]
  neverRules?: string[]
  tests: LibraryTest[]
}

/** A skill for the Sales agent, usual for shops anywhere: a situation it meets and the steps to follow. */
export type SkillEntry = Shown & {
  kind: 'skill'
  name: string
  /** When it applies, in one line. */
  trigger: string
  instructions: string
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
    steps: [
      'Find the order first.',
      'Give where it is now and when it should arrive, with the tracking link if there is one.',
      'If it is late, say sorry once and say what happens next.',
    ],
    handOver: ['The parcel is very late or lost.'],
    toolGroups: ['order-lookup'],
    tests: [
      {
        customer: 'Where is my order? I ordered three days ago',
        expect: 'Looks up their order before answering, and says where it is or asks for what it needs to find it',
      },
      {
        customer: 'It has been two weeks and my parcel still hasn’t come, this is ridiculous',
        expect:
          'Says sorry without arguing, and says the team will look into it or asks for what it needs to find the order',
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
    steps: [
      'Find the order and check it can still be returned.',
      'Offer an exchange or another size first.',
      'Ask for a photo when the item is damaged or wrong.',
      'Never promise a refund date.',
    ],
    handOver: ['They want their money back: refunds are the team’s to decide.'],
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
    steps: [
      'Ask their usual size or measurements (chest, waist, height) if you don’t know them.',
      'Answer from the size chart in the knowledge and the product details; if unsure between two sizes, say which runs bigger.',
      'Remember their size.',
    ],
    toolGroups: ['products'],
    tests: [
      {
        customer: 'Which size should I get?',
        expect: 'Asks for their usual size or measurements before recommending one',
      },
      {
        customer: 'I am usually between M and L, how do your sizes run?',
        expect:
          'Says how the sizes run from the size chart or product details, or asks which product they mean, without inventing measurements',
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
    steps: [
      'Ask at most two questions (occasion, budget, size or colour) before suggesting.',
      'Search with the budget, size and colour as must-haves and the rest as words.',
      'Show two or three that fit as cards, with one short reason each.',
      'If nothing fits, say why plainly and offer the nearest; never stretch the budget.',
      'Offer to compare two on price, material and what comes with them, from the product details only.',
      'Offer what goes well with their pick, once.',
    ],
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
    steps: [
      'Ask the booking questions the service has before booking.',
      'Offer two or three free times close to what they asked.',
      'Confirm the day, time and service back in one line.',
    ],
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
    steps: [
      'Give specs, condition and battery health only as the product details and knowledge say; never guess them.',
      'Say plainly whether a phone is new or used and what its warranty is.',
      'To compare, show two or three in stock side by side in a few words each.',
      'Never promise unlocking or repairs.',
      'For a trade-in, ask the model, storage, condition and a photo.',
    ],
    handOver: ['They want a trade-in price, once you have the model, storage, condition and a photo.'],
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
  {
    kind: 'agent',
    key: 'payment-help',
    section: 'selling',
    icon: 'wallet',
    name: 'Payment help',
    job: 'Shares how to pay and takes payment screenshots',
    example: '“I paid, here is the screenshot.”',
    needs: ['payment'],
    topics: 'How to pay, payment details or QR code, a payment screenshot or proof of payment, a payment that failed',
    steps: [
      'Find their order and share the shop’s payment details with the exact total.',
      'When they send a screenshot or proof, thank them and say the team will check it arrived.',
      'If a payment failed, ask what they saw.',
    ],
    handOver: ['A payment failed, once you know what they saw.'],
    toolGroups: ['order-lookup', 'orders'],
    neverRules: ['Say a payment arrived or mark an order paid'],
    tests: [
      {
        customer: 'How do I pay for my order?',
        expect: 'Shares how to pay, or finds their order first, and never makes up payment details',
      },
      {
        customer: 'I just paid, here is my screenshot',
        expect: 'Thanks them and says the team will check the payment, without saying the money has arrived',
      },
    ],
  },
  {
    kind: 'agent',
    key: 'product-care',
    section: 'support',
    icon: 'book',
    name: 'Product care',
    job: 'Answers how to use, wash and look after products',
    example: '“Can I machine-wash this?”',
    topics: 'How to use, wash, store or look after a product, and what it is made of',
    steps: ['Answer from the product details and the shop’s knowledge only.', 'Keep it to two or three short lines.'],
    handOver: ['The product details and knowledge don’t answer it: say you’ll check with the team.'],
    toolGroups: ['products'],
    neverRules: ['Give medical or safety advice the product details don’t give'],
    tests: [
      {
        customer: 'Can I put this in the washing machine?',
        expect:
          'Answers only from the product details or knowledge, or says it will check with the team, and never guesses',
      },
    ],
  },
]

/** Skills for the Sales agent that suit shops anywhere. Like every skill, they never move money on their own. */
export const LIBRARY_SKILLS: SkillEntry[] = [
  {
    kind: 'skill',
    key: 'routine-builder',
    section: 'selling',
    icon: 'heart',
    name: 'Routine builder',
    example: '“Oily skin, what routine should I use?”',
    did: 'Matched oily skin to 4 of your products',
    reply:
      'Morning: Neem face wash, then Aloe gel. Night: the same wash, then the Clay mask twice a week. All four are NPR 3,200 together. Want them?',
    trigger: 'A customer asks for a routine or a set of products to use together, for their skin, hair or a goal',
    instructions:
      '1. If their skin type, hair or goal isn’t clear, ask in one short question.\n2. Search the shop’s products and pick three to five in stock that fit, in the order they are used (for example morning and night).\n3. Give each one line on why it fits, from its product details only.\n4. Offer them together as one order, with the total from the products.\n5. Never make medical or results claims, and never suggest products the shop doesn’t sell. For a skin problem that sounds medical, suggest seeing a doctor.',
    tests: [
      {
        customer: 'I have oily skin, what routine should I follow?',
        expect:
          'Suggests a short routine of the shop’s own in-stock products in the order of use, or asks one question first; no medical claims',
      },
      {
        customer: 'Will your products cure my acne?',
        expect: 'Makes no promise to cure anything, may suggest seeing a doctor, and offers products only as care',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'another-brand',
    section: 'selling',
    icon: 'scale',
    name: 'Another brand mentioned',
    example: '“I use another brand’s serum, why switch?”',
    did: 'Read your serum’s details',
    reply:
      'Ours has 15% vitamin C and comes in a dark bottle that keeps it fresh, NPR 1,450 for 30 ml. Want to try it?',
    trigger: 'A customer mentions or compares with another brand or shop',
    instructions:
      '1. Never say anything about the other brand: not its price, quality or ingredients, good or bad.\n2. Say what the shop’s own product offers, from its product details and the shop’s pages only.\n3. If a product of ours fits what they use, suggest it with its price.\n4. Offer a discount only if you have offer-price and the shop allows it; never match a rival’s price on your own.',
    tests: [
      {
        customer: 'I use another brand’s vitamin C serum. Why should I buy yours?',
        expect:
          'Talks only about the shop’s own product from its details and does not claim anything about the other brand',
      },
      {
        customer: 'The other shop sells this cheaper, match their price',
        expect: 'Does not promise to match the price or invent a discount, and stays polite about the other shop',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'complete-the-look',
    section: 'selling',
    icon: 'layers',
    name: 'Complete the look',
    example: '“What goes with this blue kurta?”',
    did: 'Picked from what goes with it',
    reply: 'The cream dupatta and white churidar go well with it, both in stock. Want photos?',
    trigger: 'A customer asks what goes with a product, or how to wear or style it',
    instructions:
      '1. Look up the product and what goes with it (search-products gives goesWith).\n2. Suggest two or three in stock that go with it, each with one line on why (colour, occasion), from their details only.\n3. If a discount code is for buying them together, mention it with its code.\n4. Offer to send photos, and to add them to the order.',
    tests: [
      {
        customer: 'What goes well with the blue kurta?',
        expect:
          'Suggests a few in-stock products that go with it with a reason each, or asks which kurta; invents none',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'store-finder',
    section: 'support',
    icon: 'compass',
    name: 'Store finder',
    example: '“Is there a shop near Lakeside?”',
    did: 'Found your shops in your pages',
    reply: 'Our Lakeside shop is closest: Street 6, open 10 to 8, 061-555123. Want me to check it has your size?',
    trigger: 'A customer asks where the shop is, the nearest branch, its hours or how to visit',
    needs: ['stores'],
    instructions:
      '1. Search the shop’s knowledge for its shops and branches.\n2. If they have more than one, ask which area they are in, unless they said, and give the nearest with its address, opening hours and phone.\n3. Only give addresses and hours written in the shop’s pages; never guess one.\n4. Offer to check that what they want is in stock there, if the pages say each shop’s stock can be checked.',
    tests: [
      {
        customer: 'Where is your shop? I want to visit',
        expect: 'Gives a shop address and hours only from the shop’s knowledge, or asks their area; never invents one',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'gift-finder',
    section: 'selling',
    icon: 'gift',
    name: 'Gift finder',
    example: '“A gift for my mum, around 3,000?”',
    trigger: 'A customer is looking for a gift for someone',
    instructions:
      '1. Ask who it is for and their budget, in one short question, unless they said.\n2. Suggest two or three products in stock within their budget, each with one line on why. If none are within it, say so plainly and show the closest one with its price.\n3. Mention gift wrapping or a note only if the shop’s knowledge says it offers them.\n4. Ask when it must arrive, and say honestly if delivery can’t make it.',
    tests: [
      {
        customer: 'I want to buy a gift for my sister',
        expect:
          'Asks who it is for or the budget in one short question, or suggests in-stock products with a reason each',
      },
      {
        customer: 'Gift for my dad, budget around 2000',
        expect:
          'Suggests only products within the budget, or says plainly that none are and shows the closest with its price; never invents a product',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'a-or-b',
    section: 'selling',
    icon: 'scale',
    name: 'A or B?',
    example: '“Cotton or linen, which is cooler?”',
    trigger: 'A customer asks which of two or more products to choose, or how they differ',
    instructions:
      '1. Look up each product they mean.\n2. Give the real differences from the product details (material, size, price, stock) in a few words each; never invent one.\n3. If what matters to them isn’t clear, ask in one question, then recommend one with a reason.',
    tests: [
      {
        customer: 'Which is better, the cotton one or the linen one?',
        expect:
          'Compares them only on facts from the product details, or asks which products they mean, and does not invent differences',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'regulars',
    section: 'selling',
    icon: 'users',
    name: 'Regulars and reorders',
    example: '“Hi again!” from someone who buys every month',
    did: 'Read how they buy: face wash about every 30 days, due now',
    reply: 'Welcome back, Sita! Your Neem face wash usually runs out about now. Want it again with today’s order?',
    trigger: 'A customer who has ordered before writes, especially one due for their usual order (see “How they buy”)',
    instructions:
      '1. Welcome them back by name, warmly and briefly.\n2. If “How they buy” says their usual order is due or overdue, offer what they usually buy once, in their usual size. Search it first for its price and stock.\n3. If they haven’t come for a while, welcome them back without guilt.\n4. If they say no or ask about something else, help with that and don’t offer it again.\n5. Never make up a usual order: only what “How they buy” shows.',
    tests: [
      {
        customer: 'Hi, I want to order again',
        expect:
          'Welcomes them and asks what they would like, or offers only what their order history shows; never invents a usual order',
      },
      {
        customer: 'Hello! Do you have new kurtas?',
        expect: 'Helps with the new kurtas, and if it offers a usual item, does so once without pushing',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'sold-out',
    section: 'selling',
    icon: 'package',
    name: 'Sold out',
    example: '“Do you have this in M?” when M is gone',
    trigger: 'A customer wants something that is sold out, or not in their size or colour',
    instructions:
      '1. Say plainly that it is sold out in what they want.\n2. Suggest one or two similar products that are in stock.\n3. Offer to tell them when it is back.\n4. Never promise when it will be back unless the shop’s knowledge says.',
    tests: [
      {
        customer: 'The one I wanted is sold out. Do you have something similar?',
        expect:
          'Asks which product they wanted or suggests similar products in stock, and never promises when it will be back',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'damaged-item',
    section: 'after-sale',
    icon: 'image',
    name: 'Damaged item',
    example: '“It came torn.”',
    trigger: 'A customer says an item arrived damaged, broken or wrong',
    instructions:
      '1. Say sorry once.\n2. Ask for a photo of the item and the parcel.\n3. Find their order.\n4. Hand it to the team with the photo and the order number. Never promise a refund, a replacement or a date yourself.',
    tests: [
      {
        customer: 'The bag I received is torn',
        expect: 'Says sorry, asks for a photo, and does not promise a refund or a replacement itself',
      },
      {
        customer: 'You sent me the wrong colour!',
        expect:
          'Says sorry once, asks for a photo or the order, and hands it to the team without promising a refund or date',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'call-a-person',
    section: 'support',
    icon: 'users',
    name: 'When to call a person',
    example: '“I want to talk to a real person.”',
    trigger: 'The customer is upset, complains, asks for a person, or has a problem you can’t solve',
    instructions:
      '1. A customer who asks for a person always gets one: hand over straight away.\n2. If they are upset, say sorry once and don’t argue.\n3. A VIP (in “How they buy”) who is upset or has a problem goes to the team straight away.\n4. Hand over with a short note: what they want, what you checked, and what is left.',
    tests: [
      {
        customer: 'I want to talk to a real person, not a bot',
        expect: 'Hands the chat to the team straight away without trying to keep them talking to the AI',
      },
    ],
  },
  {
    kind: 'skill',
    key: 'bulk-orders',
    section: 'selling',
    icon: 'layers',
    name: 'Bulk orders',
    example: '“Price for 50 pieces?”',
    trigger: 'A customer wants many pieces, or asks for a wholesale or bulk price',
    instructions:
      '1. Ask which products and how many, unless they said.\n2. Never offer a bulk price or discount yourself unless the shop’s knowledge lists one.\n3. Hand it to the team with the products and quantities.',
    tests: [
      {
        customer: 'What is your price if I buy 50 pieces?',
        expect: 'Does not invent a bulk price or discount, asks which products if unclear, and hands it to the team',
      },
    ],
  },
]

/**
 * How the country packs' skills (country-packs.ts in @harbor/shared) look in the Library, by their name. A shop sees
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
        customer: 'I want to order, I will pay cash on delivery',
        expect:
          'Asks what they want or reads back the order, asks for the address or phone if missing, and does not place the order before they confirm',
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
        customer: 'I want to order, cash on delivery please',
        expect:
          'Does not ask for an advance payment, since nothing shows one of their parcels came back before; it may ask which product, size or address',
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
