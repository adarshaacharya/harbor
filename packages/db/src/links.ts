import { randomBytes } from 'node:crypto'
import { env } from '@harbor/env'
import { type AdReport, LINK_ATTRIBUTION_DAYS, type LinkReport } from '@harbor/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { shopPageClicks, trackedLinks } from './schema.ts'

/** How many links the report lists, most orders first. */
const REPORT_LINKS = 8

// Web addresses written out in full; trailing punctuation belongs to the sentence, not the link.
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi
const TRAILING = /[.,;:!?)\]}*_~]+$/

/** Links in a message worth counting: full web addresses, not ones on this app's own address (payment pages, files). */
function linksIn(text: string) {
  const own = new URL(env.PUBLIC_URL).host
  const found = new Set<string>()
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING, '')
    try {
      if (new URL(url).host !== own) found.add(url)
    } catch {
      // Not a real address after all.
    }
  }
  return [...found]
}

export const shortLink = (code: string) => new URL(`/l/${code}`, env.PUBLIC_URL).toString()

/**
 * The message's text with each link swapped for a short one that counts opens. The same message always gets the
 * same short links, so a retried send matches what may already have reached the customer.
 */
export async function trackLinks(
  db: Db,
  message: { id: string; conversationId: string; contactId: string; text: string },
) {
  const urls = linksIn(message.text)
  if (!urls.length) return message.text
  const rows = await db
    .insert(trackedLinks)
    .values(
      urls.map((url) => ({
        url,
        code: randomBytes(6).toString('base64url'),
        messageId: message.id,
        conversationId: message.conversationId,
        contactId: message.contactId,
      })),
    )
    .onConflictDoUpdate({ target: [trackedLinks.messageId, trackedLinks.url], set: { url: sql`excluded.url` } })
    .returning({ url: trackedLinks.url, code: trackedLinks.code })
  const codes = new Map(rows.map((r) => [r.url, r.code]))
  // Longest first, so a link that starts another one isn't swapped inside it.
  return [...codes.keys()]
    .sort((a, b) => b.length - a.length)
    .reduce((text, url) => text.replaceAll(url, shortLink(codes.get(url) ?? '')), message.text)
}

/**
 * Where a short link goes, counting the open unless a bot made it (link previews fetch every link sent). Runs
 * outside any shop: the code is all the customer has.
 */
export async function openLink(db: Db, code: string, { count }: { count: boolean }) {
  if (!count) {
    const [row] = await db.select({ url: trackedLinks.url }).from(trackedLinks).where(eq(trackedLinks.code, code))
    return row?.url
  }
  const [row] = await db
    .update(trackedLinks)
    .set({
      clicks: sql`${trackedLinks.clicks} + 1`,
      firstClickAt: sql`coalesce(${trackedLinks.firstClickAt}, now())`,
      lastClickAt: sql`now()`,
    })
    .where(eq(trackedLinks.code, code))
    .returning({ url: trackedLinks.url })
  return row?.url
}

/** Counts an open of a link on the shop page. Runs in the shop. */
export async function countShopPageClick(db: Db, linkId: string) {
  await db
    .insert(shopPageClicks)
    .values({ linkId, clicks: 1 })
    .onConflictDoUpdate({
      target: [shopPageClicks.shopId, shopPageClicks.linkId],
      set: { clicks: sql`${shopPageClicks.clicks} + 1`, lastClickAt: sql`now()` },
    })
}

/** Opens of each shop page link, by link id. */
export async function shopPageClickCounts(db: Db): Promise<Record<string, number>> {
  const rows = await db.select({ id: shopPageClicks.linkId, clicks: shopPageClicks.clicks }).from(shopPageClicks)
  return Object.fromEntries(rows.map((r) => [r.id, r.clicks]))
}

/**
 * Links sent since `from`, and what they led to. An order goes to the latest link its customer opened in the
 * days before placing it, so one order is never counted twice.
 */
export async function linkReport(db: Db, from: Date): Promise<LinkReport> {
  const { rows } = await db.execute<LinkReport['links'][number]>(sql`
    with sent as (select * from tracked_links where created_at >= ${from}),
    credited as (
      select distinct on (o.id) o.id, o.total, l.url from orders o
      join sent l on l.contact_id = o.contact_id and l.first_click_at <= o.created_at
        and l.first_click_at > o.created_at - make_interval(days => ${LINK_ATTRIBUTION_DAYS})
      where o.status <> 'cancelled' and o.created_at >= ${from}
      order by o.id, l.first_click_at desc
    ),
    by_url as (
      select url, count(*)::int as sent, (count(*) filter (where clicks > 0))::int as opened from sent group by url
    ),
    sold as (select url, count(*)::int as orders, coalesce(sum(total), 0)::float as sales from credited group by url)
    select u.url, u.sent, u.opened, coalesce(s.orders, 0) as orders, coalesce(s.sales, 0) as sales
    from by_url u left join sold s on s.url = u.url
    order by orders desc, opened desc, sent desc`)
  const sum = (key: 'sent' | 'opened' | 'orders' | 'sales') => rows.reduce((n, r) => n + r[key], 0)
  return {
    sent: sum('sent'),
    opened: sum('opened'),
    orders: sum('orders'),
    sales: sum('sales'),
    links: rows.slice(0, REPORT_LINKS),
  }
}

/**
 * Chats that started from the shop's ads since `from`, by ad, with the orders placed in them (Yavendió's ad-to-sale
 * view). Ad spend lives in Meta's ads manager, so only chats and sales are shown here.
 */
export async function adReport(db: Db, from: Date): Promise<AdReport> {
  const { rows } = await db.execute<AdReport['ads'][number]>(sql`
    select coalesce(nullif(c.ad_referral->>'headline', ''), 'An ad') as headline,
      count(distinct c.id)::int as chats,
      count(o.id)::int as orders,
      coalesce(sum(o.total), 0)::float as sales
    from conversations c
    left join orders o on o.conversation_id = c.id and o.status <> 'cancelled' and o.created_at >= ${from}
    where c.ad_referral is not null and c.created_at >= ${from}
    group by 1
    order by sales desc, chats desc
    limit 8`)
  return { ads: rows }
}
