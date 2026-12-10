import { useQuery } from '@tanstack/react-query'
import { formatDistanceToNowStrict } from 'date-fns'
import sheetsLogo from '@/assets/brands/google-sheets.svg'
import shopifyLogo from '@/assets/brands/shopify.svg'
import wooLogo from '@/assets/brands/woocommerce.svg'
import {
  agentsQuery,
  catalogSourceQuery,
  conversationCountsQuery,
  inboxesQuery,
  needsQuery,
  orderCountsQuery,
  qualitySummaryQuery,
  tasksQuery,
} from '@/lib/api'

const CHANNEL_NAMES: Record<string, string> = {
  whatsapp: 'WhatsApp',
  messenger: 'Messenger',
  instagram: 'Instagram',
  email: 'Email',
}

/**
 * Counts only where the number is the work: what needs you next to Home (the same list Home shows) and unread chats
 * next to Inbox. Everything else gets a dot (Multica: one count, dots for the rest).
 */
export function useNavBadges(): Record<string, number> {
  const { data: needs } = useQuery(needsQuery)
  const { data: conversationCounts } = useQuery(conversationCountsQuery('active'))
  return {
    '/home': needs?.length ?? 0,
    '/inbox': conversationCounts?.unread ?? 0,
  }
}

/**
 * A dot where something waits but the number isn't the point: orders to confirm, a chat job waiting on you, chats to
 * check. Anything that waits on the owner is on Home's list too; the dot says where it is.
 */
export function useNavDots(): Record<string, boolean> {
  const { data: orderCounts } = useQuery(orderCountsQuery)
  const { data: tasks = [] } = useQuery(tasksQuery)
  const { data: quality } = useQuery(qualitySummaryQuery)
  return {
    '/orders': (orderCounts?.pending ?? 0) > 0,
    '/assistant': tasks.some((t) => t.kind !== 'routine' && t.status === 'needs'),
    '/review': (quality?.open ?? 0) > 0,
  }
}

/**
 * Nav items with something happening right now: a live dot next to Agents while an agent is working, next to
 * Assistant while a job from one of your chats runs, and next to Routines while a routine runs.
 */
export function useNavLive(): Record<string, boolean> {
  const { data: agents } = useQuery({ ...agentsQuery, refetchInterval: 30_000 })
  const { data: tasks = [] } = useQuery(tasksQuery)
  const running = (routine: boolean) => tasks.some((t) => t.status === 'running' && (t.kind === 'routine') === routine)
  return {
    '/agents': Boolean(agents?.some((a) => a.working && !a.paused)),
    '/assistant': running(false),
    '/routines': running(true),
  }
}

/** Where a nav section's data comes from, when it's outside the app: its logo, one line, and whether it's broken. */
export type NavSource = { logo?: string; tip: string; problem: boolean }

const SOURCES = {
  shopify: { logo: shopifyLogo, name: 'Shopify' },
  woocommerce: { logo: wooLogo, name: 'WooCommerce' },
  google_sheets: { logo: sheetsLogo, name: 'Google Sheets' },
  sheet_link: { logo: sheetsLogo, name: 'a Google Sheet' },
} as const

/** Products from a store or sheet: its logo next to Products, and a red dot when syncing is broken. */
export function useNavSources(): Record<string, NavSource> {
  const { data } = useQuery(catalogSourceQuery)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  // A channel that can't send: a red dot on Inbox, saying which and why.
  const broken = inboxes.filter((i) => i.problem)
  const inbox: Record<string, NavSource> = broken.length
    ? {
        '/inbox': {
          tip: broken.map((i) => `${CHANNEL_NAMES[i.channel] ?? i.channel} can’t send: ${i.problem}`).join(' · '),
          problem: true,
        },
      }
    : {}
  const source = data?.source
  if (!source) return inbox
  const { logo, name } = SOURCES[source.kind]
  const mismatch = data.currencyMismatch
  const tip = source.lastError
    ? `Sync from ${name} failed: ${source.lastError}`
    : mismatch
      ? `${name} prices are in ${mismatch.catalogue}, your shop in ${mismatch.shop}`
      : `From ${name}${source.lastSyncAt ? ` · synced ${formatDistanceToNowStrict(new Date(source.lastSyncAt))} ago` : ''}`
  return { ...inbox, '/products': { logo, tip, problem: Boolean(source.lastError || mismatch) } }
}
