import type { AiToolAgent, AiToolBody } from './index.ts'

/**
 * Ready-made connections to outside services (tracking, couriers, wallets): the API calls filled in from each
 * provider's own docs, so a shop only pastes its key. Each brings a skill in plain words saying when the AI uses
 * it. Add one with its docs link; only APIs with a simple key belong here (login-token flows need an adapter).
 */
export type ActionTemplate = {
  key: string
  name: string
  category: 'Tracking' | 'Shipping' | 'Payments' | 'Returns' | 'Loyalty'
  /** What it does for the shop, in one line. */
  description: string
  /** ISO country codes it suits; empty means everywhere. */
  countries: string[]
  docsUrl: string
  /** Where the owner finds the key, in their account. */
  keyHelp: string
  /** Put before the key in its header, e.g. "ShippoToken ". */
  secretPrefix?: string
  /** Put after it, e.g. ":" for a key sent as the Basic-auth username with no password. */
  secretSuffix?: string
  tools: (Omit<AiToolBody, 'secret' | 'enabled' | 'agents'> & {
    agents: AiToolAgent[]
    /** What it lets the AI do, in the owner's words, for the setup box. */
    summary: string
  })[]
  /** `offer` is the switch's words in the setup box, e.g. "Answer “Where’s my order?” on its own". */
  skill: { name: string; trigger: string; instructions: string; agents: AiToolAgent[]; offer: string }
}

export const ACTION_TEMPLATES: ActionTemplate[] = [
  {
    key: 'aftership',
    name: 'AfterShip',
    category: 'Tracking',
    description: 'Track parcels with about 1,100 couriers worldwide.',
    countries: [],
    docsUrl: 'https://www.aftership.com/docs/tracking',
    keyHelp: 'AfterShip → Settings → API keys',
    tools: [
      {
        name: 'Track a parcel',
        description:
          'Where a parcel is now, by its tracking number: its status, latest checkpoint and expected delivery.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.aftership.com/tracking/2026-07/trackings',
        params: [{ name: 'tracking_numbers', description: 'The tracking number', type: 'string', required: true }],
        auth: 'apikey',
        authHeader: 'as-api-key',
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you where a parcel is',
      },
      {
        name: 'Start tracking a parcel',
        description: 'Add a sent order’s tracking number to AfterShip, so its progress can be followed.',
        kind: 'action',
        method: 'POST',
        url: 'https://api.aftership.com/tracking/2026-07/trackings',
        params: [{ name: 'tracking_number', description: 'The tracking number', type: 'string', required: true }],
        auth: 'apikey',
        authHeader: 'as-api-key',
        agents: ['assistant'],
        summary: 'Add sent parcels to tracking, after you approve',
      },
    ],
    skill: {
      name: 'Where is my order',
      trigger: 'A customer asks where their order or parcel is',
      instructions:
        'Find their order and its tracking number, then use Track a parcel. Tell them the latest status and the expected delivery in a sentence. If there is no tracking number yet, say the order hasn’t been sent and when it usually is.',
      agents: ['sales'],
      offer: 'Answer “Where’s my order?” on its own',
    },
  },
  {
    key: 'shippo',
    name: 'Shippo',
    category: 'Tracking',
    description: 'Track parcels with USPS, UPS, FedEx, DHL, Canada Post and more.',
    countries: ['US', 'CA', 'GB', 'AU'],
    docsUrl: 'https://docs.goshippo.com/docs/tracking/tracking/',
    keyHelp: 'Shippo → Settings → API (use the live token)',
    secretPrefix: 'ShippoToken ',
    tools: [
      {
        name: 'Track a parcel',
        description:
          'Where a parcel is now, by its courier and tracking number: its status, history and expected delivery.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.goshippo.com/tracks/{carrier}/{tracking_number}',
        params: [
          {
            name: 'carrier',
            description: 'The courier, e.g. usps, ups, fedex, dhl_express',
            type: 'string',
            required: true,
          },
          { name: 'tracking_number', description: 'The tracking number', type: 'string', required: true },
        ],
        auth: 'apikey',
        authHeader: 'Authorization',
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you where a parcel is',
      },
    ],
    skill: {
      name: 'Where is my order',
      trigger: 'A customer asks where their order or parcel is',
      instructions:
        'Find their order, its courier and tracking number, then use Track a parcel. Tell them the latest status and the expected delivery in a sentence. If there is no tracking number yet, say the order hasn’t been sent and when it usually is.',
      agents: ['sales'],
      offer: 'Answer “Where’s my order?” on its own',
    },
  },
  {
    key: 'easypost',
    name: 'EasyPost',
    category: 'Tracking',
    description: 'Track parcels with USPS, UPS, FedEx, DHL, Canada Post and more.',
    countries: ['US', 'CA', 'GB', 'AU', 'DE', 'FR', 'NL'],
    docsUrl: 'https://docs.easypost.com/docs/trackers',
    keyHelp: 'EasyPost → Account settings → API keys (production key)',
    secretSuffix: ':',
    tools: [
      {
        name: 'Track a parcel',
        description: 'Where a parcel is now, by its tracking number (and courier, if known): status and history.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.easypost.com/v2/trackers',
        params: [
          { name: 'tracking_code', description: 'The tracking number', type: 'string', required: true },
          { name: 'carrier', description: 'The courier, e.g. USPS, UPS, FedEx', type: 'string', required: false },
        ],
        auth: 'basic',
        authHeader: null,
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you where a parcel is',
      },
    ],
    skill: {
      name: 'Where is my order',
      trigger: 'A customer asks where their order or parcel is',
      instructions:
        'Find their order and its tracking number, then use Track a parcel. Tell them the latest status and the expected delivery in a sentence. If there is no tracking number yet, say the order hasn’t been sent and when it usually is.',
      agents: ['sales'],
      offer: 'Answer “Where’s my order?” on its own',
    },
  },
  {
    key: 'shipstation',
    name: 'ShipStation',
    category: 'Shipping',
    description: 'Look up shipped orders and their tracking from ShipStation.',
    countries: ['US', 'CA', 'GB', 'AU'],
    docsUrl: 'https://www.shipstation.com/docs/api/orders/list-orders/',
    keyHelp: 'ShipStation → Settings → API settings. Paste it as key:secret',
    tools: [
      {
        name: 'Look up a shipment',
        description: 'An order in ShipStation by its order number: its status, courier and tracking number.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://ssapi.shipstation.com/orders',
        params: [{ name: 'orderNumber', description: 'The order number', type: 'string', required: true }],
        auth: 'basic',
        authHeader: null,
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you if an order has shipped, and its tracking',
      },
    ],
    skill: {
      name: 'Where is my order',
      trigger: 'A customer asks where their order or parcel is',
      instructions:
        'Find their order and its tracking number, then use Track a parcel. Tell them the latest status and the expected delivery in a sentence. If there is no tracking number yet, say the order hasn’t been sent and when it usually is.',
      agents: ['sales'],
      offer: 'Answer “Where’s my order?” on its own',
    },
  },
  {
    key: 'stripe',
    name: 'Stripe',
    category: 'Payments',
    description: 'Check whether a card payment went through.',
    countries: [],
    docsUrl: 'https://docs.stripe.com/api/charges/search',
    keyHelp: 'Stripe → Developers → API keys (a read-only key)',
    tools: [
      {
        name: 'Find a payment',
        description:
          "Card payments matching a Stripe search, e.g. billing_details.email:'jane@example.com' or amount:4800 (in cents): amount, status and date.",
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.stripe.com/v1/charges/search',
        params: [
          {
            name: 'query',
            description: "A Stripe search, e.g. billing_details.email:'jane@example.com'",
            type: 'string',
            required: true,
          },
        ],
        auth: 'bearer',
        authHeader: null,
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you if a card payment went through',
      },
    ],
    skill: {
      name: 'Did my payment go through',
      trigger: 'A customer asks whether their card payment went through',
      instructions:
        'Use Find a payment with their email (from their profile, or ask for it). Say whether it succeeded, the amount and the date, in a sentence. If nothing is found, ask how and when they paid.',
      agents: ['sales'],
      offer: 'Answer “Did my payment go through?” on its own',
    },
  },
  {
    key: 'razorpay',
    name: 'Razorpay',
    category: 'Payments',
    description: 'Check the payments made for a Razorpay order.',
    countries: ['IN', 'MY', 'SG'],
    docsUrl: 'https://razorpay.com/docs/api/orders/fetch-payments/',
    keyHelp: 'Razorpay → Account & Settings → API keys. Paste it as key_id:key_secret',
    tools: [
      {
        name: 'Check order payments',
        description: 'The payments made for a Razorpay order (its id starts with order_): amount, status and method.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.razorpay.com/v1/orders/{order_id}/payments',
        params: [
          { name: 'order_id', description: 'The Razorpay order id, e.g. order_ABC123', type: 'string', required: true },
        ],
        auth: 'basic',
        authHeader: null,
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you if a payment went through',
      },
    ],
    skill: {
      name: 'Did my payment go through',
      trigger: 'A customer asks whether their online payment went through',
      instructions:
        'Find the Razorpay order id in their order’s payment details, then use Check order payments. Say whether it was paid, the amount and the method, in a sentence.',
      agents: ['sales'],
      offer: 'Answer “Did my payment go through?” on its own',
    },
  },
  {
    key: 'loop',
    name: 'Loop Returns',
    category: 'Returns',
    description: 'Check where a customer’s return or exchange is.',
    countries: [],
    docsUrl: 'https://docs.loopreturns.com/api-reference/latest/return-data/get-return-details',
    keyHelp: 'Loop → Tools & integrations → Developers → API keys',
    tools: [
      {
        name: 'Check a return',
        description: 'A return in Loop by its order name (e.g. #1001): its state, items and refund or exchange.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.loopreturns.com/api/2026-10/warehouse/return/details',
        params: [{ name: 'order_name', description: 'The order name, e.g. #1001', type: 'string', required: true }],
        auth: 'apikey',
        authHeader: 'X-Authorization',
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you where a return is',
      },
    ],
    skill: {
      name: 'Where is my return',
      trigger: 'A customer asks about their return, refund or exchange',
      instructions:
        'Use Check a return with their order name. Tell them its state and what happens next (refund or new item), in a sentence or two.',
      agents: ['sales'],
      offer: 'Answer “Where’s my return?” on its own',
    },
  },
  {
    key: 'smile',
    name: 'Smile.io',
    category: 'Loyalty',
    description: 'Look up a customer’s reward points.',
    countries: [],
    docsUrl: 'https://dev.smile.io/api/resources/customers/list-customers',
    keyHelp: 'Smile → Settings → API (private key)',
    tools: [
      {
        name: 'Check reward points',
        description: 'A customer’s loyalty points and rewards, by their email.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.smile.io/v1/customers',
        params: [{ name: 'email', description: 'The customer’s email', type: 'string', required: true }],
        auth: 'bearer',
        authHeader: null,
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you how many points they have',
      },
    ],
    skill: {
      name: 'Reward points',
      trigger: 'A customer asks about their points or rewards',
      instructions:
        'Use Check reward points with their email (from their profile, or ask for it). Tell them their points and any reward they can use, in a sentence.',
      agents: ['sales'],
      offer: 'Answer “How many points do I have?” on its own',
    },
  },
  {
    key: 'loyaltylion',
    name: 'LoyaltyLion',
    category: 'Loyalty',
    description: 'Look up a customer’s reward points.',
    countries: [],
    docsUrl: 'https://developers.loyaltylion.com/api-reference/v2/resources/customers/list-customers',
    keyHelp: 'LoyaltyLion → Manage → Settings → API keys',
    tools: [
      {
        name: 'Check reward points',
        description: 'A customer’s loyalty points and rewards, by their email.',
        kind: 'lookup',
        method: 'GET',
        url: 'https://api.loyaltylion.com/v2/customers',
        params: [{ name: 'email', description: 'The customer’s email', type: 'string', required: true }],
        auth: 'bearer',
        authHeader: null,
        agents: ['sales', 'assistant'],
        summary: 'Tell customers and you how many points they have',
      },
    ],
    skill: {
      name: 'Reward points',
      trigger: 'A customer asks about their points or rewards',
      instructions:
        'Use Check reward points with their email (from their profile, or ask for it). Tell them their points and any reward they can use, in a sentence.',
      agents: ['sales'],
      offer: 'Answer “How many points do I have?” on its own',
    },
  },
]

/** The templates for a shop: those made for its country first, then the ones for everywhere. */
export function templatesFor(country?: string | null) {
  const fits = (t: ActionTemplate) => t.countries.length === 0 || (country ? t.countries.includes(country) : false)
  const local = (t: ActionTemplate) => (country && t.countries.includes(country) ? 0 : 1)
  return ACTION_TEMPLATES.map((t) => ({ ...t, fits: fits(t) })).sort(
    (a, b) => Number(b.fits) - Number(a.fits) || local(a) - local(b),
  )
}
