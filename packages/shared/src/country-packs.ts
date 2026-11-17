import type { PaymentMethodKind } from './index.ts'

/**
 * What shops in a place usually set up: payment providers, their own payment methods, ready-made apps and skills.
 * Suggestions only, never applied by themselves; the setup agent and the Operations agent offer them and the owner
 * picks. A shop gets the global pack, its region's and its country's, so a country without a pack still starts well.
 * Adding a place is adding data here, never code.
 */
export type PackSkill = { name: string; trigger: string; instructions: string }
export type CountryPack = {
  name: string
  /** Payment provider ids (packages/payments) usual here. */
  payments?: string[]
  /** The shop's own ways to be paid, as the owner would add them in Settings → Payments. */
  methods?: { kind: PaymentMethodKind; label: string }[]
  /** Ready-made app keys (action-templates.ts). */
  apps?: string[]
  skills?: PackSkill[]
}

export const REGIONS = {
  europe: [
    ...['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT'],
    ...['LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH', 'GB'],
  ],
  northAmerica: ['US', 'CA'],
  oceania: ['AU', 'NZ'],
  southAsia: ['NP', 'IN', 'PK', 'BD', 'LK'],
  southeastAsia: ['ID', 'PH', 'VN', 'TH', 'SG', 'MY'],
  africa: ['NG', 'GH', 'KE', 'ZA', 'UG', 'TZ', 'RW', 'CM', 'CI', 'SN', 'SL', 'ZM', 'EG', 'ET'],
  middleEast: ['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'JO'],
  latinAmerica: ['MX', 'BR', 'AR', 'CL', 'CO', 'PE'],
} as const
export type Region = keyof typeof REGIONS

const confirmCod: PackSkill = {
  name: 'Confirm cash on delivery',
  trigger: 'A customer orders and will pay cash on delivery',
  instructions:
    '1. Read back the items, the total to pay on delivery and the delivery address.\n2. Make sure you have a phone number the courier can call.\n3. If the address isn’t enough for a courier to find, ask once for what is missing, or for a location pin.\n4. Ask them to confirm before you place the order.\n5. Tell them roughly when it arrives.',
}

const codAdvance: PackSkill = {
  name: 'Advance on risky cash orders',
  trigger: 'A cash on delivery order shows a reason for care (check-orders), before it is sent',
  instructions:
    '1. Ask for the advance only when one of their own parcels came back undelivered before; anything else (a big order, a far area, a second order) is for the team to judge, so just confirm as usual.\n2. Send the payment details with askAdvance saying why, so the shop’s advance is asked even on a small order.\n3. Say it kindly and plainly: a small advance now covers the delivery, the rest is paid on delivery, and name the shop so they know it’s really us.\n4. Never mention other customers, areas or numbers.\n5. If they won’t pay an advance, don’t cancel: hand it to the team.',
}

const GLOBAL: CountryPack = {
  name: 'Everywhere',
  payments: ['stripe', 'paypal'],
  methods: [
    { kind: 'cash', label: 'Cash on delivery' },
    { kind: 'bank', label: 'Bank transfer' },
  ],
  apps: ['aftership'],
  skills: [
    {
      name: 'Where is my order',
      trigger: 'A customer asks where their order or parcel is',
      instructions:
        '1. Find their order.\n2. If it has a tracking number, check where it is and tell them the latest status in a sentence.\n3. If it hasn’t been sent yet, say so and when it usually goes out.\n4. If it is late, say sorry and hand it to the team.',
    },
  ],
}

const REGION_PACKS: Record<Region, CountryPack> = {
  europe: {
    name: 'Europe',
    payments: ['mollie'],
    skills: [
      {
        name: 'Cancel within 14 days',
        trigger: 'A customer wants to cancel or send back an online order soon after getting it',
        instructions:
          '1. Customers in Europe and the UK can usually cancel an online order within 14 days of receiving it.\n2. Check the order and when it arrived.\n3. Explain the shop’s returns steps.\n4. Hand the refund to the team; never promise money back yourself.',
      },
      {
        name: 'Privacy requests',
        trigger: 'A customer asks what data the shop keeps about them, or to delete it',
        instructions:
          '1. Thank them and say the team will handle it.\n2. Don’t share or delete anything yourself.\n3. Hand the chat to the team.',
      },
    ],
  },
  northAmerica: { name: 'North America', apps: ['shippo', 'easypost', 'shipstation'] },
  oceania: { name: 'Oceania', apps: ['shippo'] },
  southAsia: { name: 'South Asia', skills: [confirmCod, codAdvance] },
  southeastAsia: {
    name: 'Southeast Asia',
    payments: ['xendit'],
    methods: [{ kind: 'qr', label: 'QR code (QRIS, PromptPay, PayNow and similar)' }],
  },
  africa: {
    name: 'Africa',
    payments: ['paystack', 'flutterwave'],
    methods: [{ kind: 'other', label: 'Mobile money (M-Pesa, MTN MoMo and similar)' }],
    skills: [
      {
        name: 'Mobile money payments',
        trigger: 'A customer wants to pay by mobile money',
        instructions:
          '1. Share the shop’s mobile money details from its payment methods.\n2. Ask them to send the exact total with the order number as the reference.\n3. Ask for the confirmation message or a screenshot.\n4. The team checks it arrived before the order is marked paid.',
      },
    ],
  },
  middleEast: { name: 'Middle East', skills: [confirmCod, codAdvance] },
  latinAmerica: { name: 'Latin America' },
}

const COUNTRY_PACKS: Record<string, CountryPack> = {
  NP: {
    name: 'Nepal',
    payments: ['khalti', 'esewa'],
    methods: [{ kind: 'qr', label: 'Fonepay QR' }],
    skills: [
      {
        name: 'Delivery addresses in Nepal',
        trigger: 'Taking or checking a delivery address for an order',
        instructions:
          '1. Couriers here need the town or city, the tole or street, and the ward number, e.g. “Ward 5, Jawalakhel, Lalitpur”.\n2. A landmark alone (“near the temple”) isn’t enough: ask for the tole and ward too.\n3. A location pin settles it: ask nothing more.\n4. Ask once, in one short question. If they can’t say, the team decides.',
      },
    ],
  },
  IN: {
    name: 'India',
    payments: ['razorpay'],
    methods: [{ kind: 'qr', label: 'UPI QR code' }],
    skills: [
      {
        name: 'UPI payments',
        trigger: 'A customer wants to pay by UPI',
        instructions:
          '1. Share the shop’s UPI QR code or payment link.\n2. Ask them to pay the exact total.\n3. Ask for the payment screenshot or UTR number.\n4. The team checks it arrived before the order is marked paid.',
      },
    ],
  },
  PK: {
    name: 'Pakistan',
    methods: [{ kind: 'other', label: 'JazzCash or Easypaisa number' }],
  },
  BR: { name: 'Brazil', methods: [{ kind: 'qr', label: 'Pix QR code' }] },
  US: {
    name: 'United States',
    skills: [
      {
        name: 'Returns within 30 days',
        trigger: 'A customer wants to return or exchange something',
        instructions:
          '1. Check the order and when it arrived.\n2. Explain the shop’s return window and conditions from its returns policy.\n3. Start the return if it fits.\n4. Hand any refund to the team.',
      },
    ],
  },
}

/** The region a country belongs to, if any. */
export const regionOf = (country: string | null | undefined): Region | null =>
  (Object.entries(REGIONS).find(([, list]) =>
    (list as readonly string[]).includes(country?.toUpperCase() ?? ''),
  )?.[0] as Region | undefined) ?? null

/**
 * What a shop in `country` usually sets up: the global pack, then its region's, then its country's, each kept once
 * (the most specific skill wins on a name clash). `places` names the packs used, e.g. ["Everywhere", "Africa"].
 */
export function countryPack(country: string | null | undefined) {
  const code = country?.toUpperCase() ?? ''
  const region = regionOf(code)
  const packs = [GLOBAL, region ? REGION_PACKS[region] : undefined, COUNTRY_PACKS[code]].filter(
    (p): p is CountryPack => p !== undefined,
  )
  // Keeps the first of each, so listing the most specific pack first makes it win.
  const unique = <T>(items: T[], key: (item: T) => string) =>
    items.filter((item, i) => items.findIndex((other) => key(other) === key(item)) === i)
  const specificFirst = [...packs].reverse()
  return {
    places: packs.map((p) => p.name),
    // A Kenya shop sees Paystack before Stripe.
    payments: unique(
      specificFirst.flatMap((p) => p.payments ?? []),
      (id) => id,
    ),
    methods: unique(
      specificFirst.flatMap((p) => p.methods ?? []),
      (m) => m.label,
    ),
    apps: unique(
      specificFirst.flatMap((p) => p.apps ?? []),
      (key) => key,
    ),
    skills: unique(
      specificFirst.flatMap((p) => p.skills ?? []),
      (s) => s.name.toLowerCase(),
    ),
  }
}
export type CountryPackSuggestions = ReturnType<typeof countryPack>

/** Every pack, for the check that their payments, apps and skills exist and are valid. */
export const ALL_PACKS: CountryPack[] = [GLOBAL, ...Object.values(REGION_PACKS), ...Object.values(COUNTRY_PACKS)]
