import { type InboundMessage, metaAdapter, type SocialPost } from '@harbor/channels'
import { type Db, metaCredentials } from '@harbor/db'
import { log } from '@harbor/log'
import { findShopPost, linksIn, metaPostChannel, postKey } from '@harbor/posts/shared'
import type { Attachment, SharedPost } from '@harbor/shared'

/** The shop's recent posts looked through for a link or id the shop's records don't have (posted from the phone). */
const RECENT = 50
const TIMEOUT_MS = 8_000

/**
 * What the customer shared or linked to, as 'post' and 'reel' attachments the AI and the team read: an Instagram
 * post or reel they shared from the app (its picture already downloaded, its caption from Instagram), and links in
 * their text to one of the shop's own posts. Each is matched to the shop's post when it is one, with the products
 * that post is for. A link that isn't the shop's adds nothing: the AI reads the link itself.
 */
export async function withSharedPosts(db: Db, item: InboundMessage, attachments: Attachment[]) {
  const recent = recentPosts(db)
  const out = [...attachments]
  if (item.shared) {
    const at = out.findIndex((a) => a.type === item.type)
    const mediaId = item.shared.mediaId
    const found = mediaId
      ? ((await findShopPost(db, { mediaId })) ?? (await recent.find('instagram', (p) => p.id === mediaId)))
      : null
    const post: SharedPost = { ...found, caption: item.shared.caption || found?.caption, mediaId }
    const file = out[at]
    if (file) out[at] = { ...file, post }
    else out.push({ type: item.type, post })
  }
  for (const link of linksIn(item.text)) {
    const key = postKey(link)
    const channel = metaPostChannel(key)
    const found =
      (await findShopPost(db, { link })) ??
      (channel ? await recent.find(channel, (p) => Boolean(p.permalink && postKey(p.permalink) === key)) : null)
    if (found) out.push({ type: 'post', post: { ...found, link } })
  }
  return out
}

/** The shop's own recent Instagram and Facebook posts, read once per message and only when needed. */
function recentPosts(db: Db) {
  const loaded = new Map<'instagram' | 'messenger', Promise<SocialPost[]>>()
  const load = async (channel: 'instagram' | 'messenger') => {
    const credentials = await metaCredentials(db, channel)
    const adapter = credentials && metaAdapter(channel, credentials)
    if (!credentials || !adapter?.listPosts) return []
    return Promise.race([
      adapter.listPosts(credentials.accountId, RECENT),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS)),
    ]).catch((err) => {
      log.warn(`[shared-posts] ${channel} posts:`, err instanceof Error ? err.message : err)
      return []
    })
  }
  return {
    async find(channel: 'instagram' | 'messenger', match: (p: SocialPost) => boolean): Promise<SharedPost | null> {
      if (!loaded.has(channel)) loaded.set(channel, load(channel))
      const post = (await loaded.get(channel))?.find(match)
      if (!post) return null
      // A comment rule on it may name its product.
      const known = await findShopPost(db, { mediaId: post.id })
      return {
        ours: true,
        caption: post.caption || known?.caption,
        mediaId: post.id,
        link: post.permalink ?? undefined,
        products: known?.products ?? [],
      }
    },
  }
}
