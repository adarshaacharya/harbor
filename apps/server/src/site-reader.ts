import { type Db, knowledgeSources, saveKnowledge } from '@harbor/db'
import type { ShopSiteRead } from '@harbor/shared'
import { SourceError } from './knowledge-files.ts'
import { fetchHtml, fetchPage } from './web-pages.ts'

/** Pages read from a shop's site at setup, at most: the home page and the ones that look useful. */
const MAX_PAGES = 15
const AT_ONCE = 3
/** What a page worth keeping is about, by its link or title. */
const USEFUL =
  /(ship|deliver|return|refund|exchange|payment|pay|cod|about|contact|faq|help|polic|terms|size|warranty|track|store|branch|location)/i

const linksOf = (html: string, base: URL) =>
  [...html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)].flatMap((m) => {
    try {
      const u = new URL(m[1] ?? '', base)
      return u.origin === base.origin && /^https?:$/.test(u.protocol) ? [`${u.origin}${u.pathname}`] : []
    } catch {
      return []
    }
  })

/** The paths robots.txt keeps every crawler out of (User-agent: *); a site without one allows all. */
async function disallowed(origin: string) {
  const robots = await fetchHtml(`${origin}/robots.txt`, 'text/plain').catch(() => null)
  if (!robots?.type.includes('text/plain')) return []
  const rules: string[] = []
  let forAll = false
  for (const line of robots.body.split('\n')) {
    const [key = '', ...rest] = line.split(':')
    const value = rest.join(':').trim()
    if (/^user-agent$/i.test(key.trim())) forAll = value === '*'
    else if (forAll && /^disallow$/i.test(key.trim()) && value) rules.push(value)
  }
  return rules
}

/**
 * Reads a shop's website at setup (Manifest's "try it on your store"): the home page and up to fourteen pages that
 * look useful (delivery, returns, payment, about, contact, FAQ), within robots.txt; the useful ones become the AI's
 * knowledge, once each. Also says whether it's a Shopify or WooCommerce store (to connect, so the site stays the
 * master copy of products) and the shop's name. No AI runs.
 */
export async function readSite(db: Db, raw: string, userId: string): Promise<ShopSiteRead> {
  const home = await fetchHtml(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  const base = new URL(home.url)
  const blocked = await disallowed(base.origin)
  const allowed = (url: string) => !blocked.some((rule) => new URL(url).pathname.startsWith(rule))
  const sitemap = await fetchHtml(`${base.origin}/sitemap.xml`, 'application/xml,text/xml')
    .then((s) => [...s.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1] ?? ''))
    .catch(() => [] as string[])
  const candidates = [...new Set([...linksOf(home.body, base), ...sitemap.filter((u) => u.startsWith(base.origin))])]
    .filter((u) => USEFUL.test(new URL(u).pathname) && allowed(u) && !/\.(xml|jpg|png|pdf|zip)$/i.test(u))
    .slice(0, MAX_PAGES - 1)

  const existing = new Set(
    (await db.select({ url: knowledgeSources.url }).from(knowledgeSources)).flatMap((r) => (r.url ? [r.url] : [])),
  )
  const kept: ShopSiteRead['kept'] = []
  let read = 1
  for (let i = 0; i < candidates.length; i += AT_ONCE) {
    const pages = await Promise.all(
      candidates.slice(i, i + AT_ONCE).map(async (url) => ({ url, page: await fetchPage(url).catch(() => null) })),
    )
    for (const { url, page } of pages) {
      if (!page) continue
      read++
      const title = (page.title || new URL(url).pathname).slice(0, 120)
      if (page.text.length < 200 || existing.has(url)) continue
      await saveKnowledge(db, { kind: 'url', title, url, content: page.text, createdByUserId: userId }).catch((err) => {
        if (!(err instanceof SourceError)) throw err
      })
      kept.push({ title, url })
    }
  }
  const platform = /cdn\.shopify\.com|Shopify\.theme/.test(home.body)
    ? 'shopify'
    : /wp-content\/plugins\/woocommerce|woocommerce/i.test(home.body)
      ? 'woocommerce'
      : null
  const name =
    home.body.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    home.body.match(/<title[^>]*>([^<|–-]+)/i)?.[1]?.trim() ??
    null
  return { read, kept, platform, name: name?.slice(0, 80) ?? null }
}
