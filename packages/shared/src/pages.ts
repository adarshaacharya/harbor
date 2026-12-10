import { z } from 'zod'
import { CHANNELS, CONTACT_SEGMENTS, MONEY_PERIODS, ORDER_STATUSES, PAYMENT_STATUSES } from './index.ts'

/**
 * The app's pages and what their links may say: one list, so the pages (their routes read the same fields) and the
 * Assistant's open-page tool can't disagree on a page's address or its filters.
 */
export const PAGES = {
  home: { path: '/home', title: 'Home' },
  inbox: { path: '/inbox', title: 'Inbox' },
  orders: { path: '/orders', title: 'Orders' },
  bookings: { path: '/bookings', title: 'Bookings' },
  products: { path: '/products', title: 'Products' },
  customers: { path: '/customers', title: 'Customers' },
  money: { path: '/money', title: 'Money' },
  agents: { path: '/agents', title: 'Agents' },
  routines: { path: '/routines', title: 'Routines' },
  review: { path: '/review', title: 'Review' },
  marketing: { path: '/posts', title: 'Marketing' },
  broadcasts: { path: '/broadcasts', title: 'Broadcasts' },
  reports: { path: '/reports', title: 'Reports' },
  settings: { path: '/settings', title: 'Settings' },
} as const
export type PageKey = keyof typeof PAGES
export const PAGE_KEYS = Object.keys(PAGES) as [PageKey, ...PageKey[]]

const day = z.iso.date().describe('A day, YYYY-MM-DD')

export const MONEY_TABS = ['collect', 'owe', 'received', 'costs'] as const

/** Each page's filters as its link carries them. Routes add their own fallbacks for a bad link. */
export const pageFilters = {
  orders: z.object({
    status: z.enum([...ORDER_STATUSES, 'all']).describe('The tab; "all" for every order. Pending when left out'),
    order: z.number().int().positive().describe('An order number to open'),
    payment: z.array(z.enum(PAYMENT_STATUSES)).min(1),
    placedFrom: day.describe('Placed on or after this day'),
    placedTo: day.describe('Placed on or before this day'),
  }),
  customers: z.object({ segment: z.enum(CONTACT_SEGMENTS) }),
  inbox: z.object({
    view: z.enum(['mine', 'unassigned', 'all']),
    status: z.enum(['active', 'snoozed', 'resolved', 'all']),
    channel: z.enum(CHANNELS),
    label: z.string().max(60),
    handler: z.enum(['ai', 'human']).describe('Chats the AI is answering, or ones a person took over'),
    review: z.enum(['needs-look']).describe('Chats flagged for the owner to look at'),
    q: z.string().max(100).describe('Words to search chats for'),
  }),
  money: z.object({
    period: z.enum(MONEY_PERIODS),
    tab: z
      .enum(MONEY_TABS)
      .describe(
        'collect: owed to the shop; owe: what the shop owes; received: money in; costs: fees, refunds, expenses',
      ),
  }),
}
export type PageFilters = { [K in keyof typeof pageFilters]: Partial<z.infer<(typeof pageFilters)[K]>> }

/**
 * A page's address with its filters. Orders' payment and placed-day filters are its table's own URL filters
 * (`payment=unpaid,partial`, `placed=2026-11-01,2026-11-30`), the same a filter picked by hand writes.
 */
export function pageLink(page: PageKey, filters: PageFilters[keyof PageFilters] = {}) {
  const params = new URLSearchParams()
  if (page === 'orders') {
    const { payment, placedFrom, placedTo, ...rest } = filters as PageFilters['orders']
    // Filtering without a tab means every order, not only the Pending tab the page opens on.
    const status = rest.status ?? (payment?.length || placedFrom || placedTo ? 'all' : undefined)
    for (const [key, value] of Object.entries({ ...rest, status }))
      if (value !== undefined) params.set(key, String(value))
    if (payment?.length) params.set('payment', payment.join(','))
    if (placedFrom || placedTo) params.set('placed', `${placedFrom ?? ''},${placedTo ?? ''}`)
  } else {
    for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, String(value))
  }
  const query = params.toString().replaceAll('%2C', ',')
  return query ? `${PAGES[page].path}?${query}` : PAGES[page].path
}
