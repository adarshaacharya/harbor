/**
 * Couriers the shop can book deliveries with from chat (packages/couriers holds each one's calls). What the app and
 * the settings page need: the name, where it works, the keys the owner pastes, and whether a booking needs an area.
 */
export const COURIERS = ['pathao', 'steadfast', 'ncm', 'redx', 'shiprocket'] as const
export type CourierId = (typeof COURIERS)[number]

export type CourierInfo = {
  label: string
  description: string
  countries: string[]
  /** What the owner pastes; secrets are saved encrypted and never sent back. */
  fields: { name: string; label: string; secret?: boolean; optional?: boolean }[]
  /** none: the address is enough; optional: an area helps; required: pick one (a branch) before booking. */
  area: 'none' | 'optional' | 'required'
  /** Address parts it needs that orders don't keep (India: PIN code and state), taken from the customer's address. */
  needs?: ('postcode' | 'state')[]
  /** Has a test environment the owner can switch to. */
  testMode: boolean
  help: string
  url: string
}

export const COURIER_INFO: Record<CourierId, CourierInfo> = {
  pathao: {
    label: 'Pathao',
    description: 'Book and track deliveries in Nepal and Bangladesh.',
    countries: ['NP', 'BD'],
    fields: [
      { name: 'clientId', label: 'Client ID' },
      { name: 'clientSecret', label: 'Client secret', secret: true },
      { name: 'username', label: 'Merchant email' },
      { name: 'password', label: 'Merchant password', secret: true },
      { name: 'storeId', label: 'Store ID' },
    ],
    area: 'optional',
    testMode: true,
    help: 'Pathao merchant panel → Developer API. Turn test mode on to use the sandbox keys shown there.',
    url: 'https://merchant.pathao.com/courier/developer-api',
  },
  steadfast: {
    label: 'Steadfast',
    description: 'Book and track deliveries in Bangladesh.',
    countries: ['BD'],
    fields: [
      { name: 'apiKey', label: 'API key' },
      { name: 'secretKey', label: 'Secret key', secret: true },
    ],
    area: 'none',
    testMode: false,
    help: 'Steadfast portal → API. Bookings are real: there is no test mode.',
    url: 'https://portal.packzy.com',
  },
  ncm: {
    label: 'Nepal Can Move',
    description: 'Book and track deliveries across Nepal.',
    countries: ['NP'],
    fields: [
      { name: 'token', label: 'API token', secret: true },
      { name: 'pickupBranch', label: 'Your pickup branch' },
    ],
    area: 'required',
    testMode: true,
    help: 'Nepal Can Move portal → API token. The pickup branch is where they collect from, like TINKUNE.',
    url: 'https://www.nepalcanmove.com',
  },
  redx: {
    label: 'RedX',
    description: 'Book and track deliveries across Bangladesh.',
    countries: ['BD'],
    fields: [
      { name: 'token', label: 'API token', secret: true },
      { name: 'pickupAreaId', label: 'Your area ID, for prices', optional: true },
    ],
    area: 'required',
    testMode: true,
    help: 'RedX merchant panel → Developer API. Turn test mode on to use the sandbox token shown there.',
    url: 'https://redx.com.bd/developer-api/',
  },
  shiprocket: {
    label: 'Shiprocket',
    description: 'Book deliveries across India with many couriers, and track them.',
    countries: ['IN'],
    fields: [
      { name: 'email', label: 'API user email' },
      { name: 'password', label: 'API user password', secret: true },
      { name: 'pickupLocation', label: 'Pickup location name' },
      { name: 'pickupPostcode', label: 'Pickup PIN code, for prices', optional: true },
    ],
    area: 'none',
    needs: ['postcode', 'state'],
    testMode: false,
    help: 'Shiprocket → Settings → API → create an API user. The pickup location is the name saved under Pickup addresses. Bookings are real.',
    url: 'https://app.shiprocket.in/api-user',
  },
}

/**
 * Where the delivery stands, the same words for every courier. `out_for_delivery`: with the rider, arriving today.
 * `attempt_failed`: the courier tried and couldn't deliver (not reachable, refused at the door, wrong address) but
 * still has the parcel, so it can try again.
 */
export const COURIER_STAGES = [
  'booked',
  'moving',
  'out_for_delivery',
  'attempt_failed',
  'delivered',
  'returned',
  'cancelled',
] as const
export type CourierStage = (typeof COURIER_STAGES)[number]

/** One courier as the settings page sees it: keys are never sent back, only whether they're saved. */
export type CourierSetting = { courier: CourierId; enabled: boolean; testMode: boolean; hasKeys: boolean }
