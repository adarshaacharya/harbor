import { commentRules, type Db, eq, inArray, posts, products, sql } from '@harbor/db'
import type { SharedPost } from '@harbor/shared'

/**
 * Finding which of the shop's own posts a customer shared or pasted a link to, from the shop's records: the posts made
 * here (and the products each was for) and the posts its comment rules watch (and their product). Matching is exact
 * (the platform's id, or the same link however it was copied); nothing is guessed from captions or photos.
 */

/**
 * The same post's link however it was copied: no tracking, "www." or "m.", or trailing slash. An Instagram post, reel
 * or IGTV link is its short code, whoever's name is in the path.
 */
export function postKey(link: string) {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www|m|web|mobile)\./, '')
  const path = url.pathname.replace(/\/+$/, '')
  if (host === 'instagram.com' || host === 'instagr.am') {
    const code = path.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/)?.[1]
    return code ? `instagram:${code}` : null
  }
  if (host === 'facebook.com' || host === 'fb.com') {
    // Old-style links name the post in the query.
    const keep = ['story_fbid', 'fbid', 'id', 'v'].flatMap((k) => {
      const v = url.searchParams.get(k)
      return v ? [`${k}=${v}`] : []
    })
    return `facebook.com${path}${keep.length ? `?${keep.join('&')}` : ''}`
  }
  return `${host}${path}`
}

/** Links in a message, at most a few. */
export function linksIn(text: string) {
  return [...new Set(text.match(/https?:\/\/[^\s<>"'“”]+/gi) ?? [])].slice(0, 3).map((l) => l.replace(/[).,!?]+$/, ''))
}

/** Is it a link to a post on Instagram or Facebook, which the shop's own recent posts could be looked up for. */
export const metaPostChannel = (key: string | null) =>
  key?.startsWith('instagram:') ? 'instagram' : key?.startsWith('facebook.com/') ? 'messenger' : null

/** One of the shop's posts, found by the platform's id for it or by a link to it. */
export async function findShopPost(db: Db, by: { mediaId?: string; link?: string }): Promise<SharedPost | null> {
  const key = by.link ? postKey(by.link) : null
  if (!by.mediaId && !key) return null
  const made = await db
    .select({ caption: posts.caption, productIds: posts.productIds, results: posts.results })
    .from(posts)
    .where(sql`jsonb_array_length(${posts.results}) > 0`)
  const here = made.find((p) =>
    p.results.some((r) => (by.mediaId && r.externalId === by.mediaId) || (key && r.url && postKey(r.url) === key)),
  )
  if (here) {
    return {
      ours: true,
      caption: here.caption || undefined,
      link: by.link,
      mediaId: by.mediaId,
      products: await named(db, here.productIds),
    }
  }
  if (!by.mediaId) return null
  const [rule] = await db
    .select({ caption: commentRules.postCaption, productId: commentRules.productId })
    .from(commentRules)
    .where(eq(commentRules.postId, by.mediaId))
    .orderBy(sql`${commentRules.productId} is null`)
    .limit(1)
  if (!rule) return null
  return {
    ours: true,
    caption: rule.caption ?? undefined,
    link: by.link,
    mediaId: by.mediaId,
    products: await named(db, rule.productId ? [rule.productId] : []),
  }
}

async function named(db: Db, ids: string[]) {
  if (!ids.length) return []
  const rows = await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, ids))
  // In the order the post listed them.
  return ids.flatMap((id) => rows.filter((r) => r.id === id))
}
