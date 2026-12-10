/**
 * A post the customer shares or links to is matched to the shop's own post and the products it is for, with made-up
 * posts, a comment rule and a chat in the dev shop (removed afterwards), Instagram's answers stubbed and no AI:
 * Instagram's shared post and reel read from the webhook (the old `share` too), a shared post made here, the same post
 * pasted as a link however it was copied, a post a comment rule watches, one posted from the phone (found among the
 * account's recent posts), links that aren't the shop's adding nothing, someone else's shared post kept with its
 * caption, and the line the AI reads. Writes shared-posts.report.json.
 *
 *   pnpm --filter @harbor/worker check:shared-posts
 */
import { writeFileSync } from 'node:fs'
import { chatHistory } from '@harbor/ai'
import { createMetaMessagingAdapter, type InboundMessage } from '@harbor/channels'
import {
  commentRules,
  contacts,
  conversations,
  encryptSecret,
  eq,
  getDb,
  inboxes,
  inShop,
  messages,
  metaCredentials,
  posts,
  products,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import type { Attachment } from '@harbor/shared'
import { withSharedPosts } from '../src/shared-posts.ts'

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

// Instagram's answer for the account's recent posts: one posted from the phone, never made here.
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  if (!url.startsWith('https://graph.facebook.com/')) return realFetch(input, init)
  if (url.includes('/media?'))
    return Response.json({
      data: [
        {
          id: 'CHECK_PHONE_MEDIA',
          caption: 'Blue saree, new in',
          permalink: 'https://www.instagram.com/reel/CHECKPHONE/',
        },
      ],
    })
  return Response.json({ data: [] })
}) as typeof fetch

// 1. What Instagram's webhook says when a customer shares a post or a reel.
const instagram = createMetaMessagingAdapter('instagram', {})
const parse = (attachments: unknown[]) =>
  instagram.parseWebhook({
    object: 'instagram',
    entry: [
      {
        id: 'IG1',
        messaging: [
          {
            sender: { id: 'u1' },
            recipient: { id: 'IG1' },
            timestamp: Date.now(),
            message: { mid: `m-${Math.random()}`, attachments },
          },
        ],
      },
    ],
  })[0] as InboundMessage | undefined
const postPayload = {
  url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1',
  title: 'Red kurta',
  ig_post_media_id: '1799',
}
const sharedPost = parse([
  { type: 'share', payload: postPayload },
  { type: 'ig_post', payload: postPayload },
])
check(
  'a shared post arrives as a post with its picture, caption and id',
  sharedPost?.type === 'post' &&
    sharedPost.media?.id === postPayload.url &&
    sharedPost.shared?.caption === 'Red kurta' &&
    sharedPost.shared.mediaId === '1799',
  JSON.stringify(sharedPost),
)
const oldShare = parse([{ type: 'share', payload: postPayload }])
check('the old `share` still reads as a post', oldShare?.type === 'post' && oldShare.shared?.mediaId === '1799')
const reel = parse([{ type: 'ig_reel', payload: { url: 'https://lookaside.fbsbx.com/reel.mp4', title: 'Eid looks' } }])
check(
  'a shared reel arrives as a reel with its video and caption',
  reel?.type === 'reel' &&
    reel.media?.id === 'https://lookaside.fbsbx.com/reel.mp4' &&
    reel.shared?.caption === 'Eid looks',
  JSON.stringify(reel),
)

// 2. Matching, in the dev shop.
const db = getDb()
// A shop with products: a second, empty test shop may sit beside the sample one.
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select s.shop_id as id from ai_settings s where exists (select 1 from products p where p.shop_id = s.shop_id) limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const message = (over: Partial<InboundMessage>): InboundMessage => ({
  kind: 'message',
  channel: 'whatsapp',
  accountId: 'check',
  from: 'check',
  externalId: 'check',
  timestamp: new Date(),
  type: 'text',
  text: '',
  ...over,
})

await inShop(shop.id, async () => {
  const [one, two] = await db.select({ id: products.id, name: products.name }).from(products).limit(2)
  if (!one || !two) throw new Error('The dev shop needs two products')
  const [post] = await db
    .insert(posts)
    .values({
      status: 'posted',
      caption: 'New kurtas for Dashain',
      productIds: [one.id],
      results: [
        {
          accountId: '00000000-0000-0000-0000-000000000000',
          channel: 'instagram',
          externalId: 'CHECK_MEDIA_1',
          url: 'https://www.instagram.com/p/CHECKCODE1/',
        },
      ],
    })
    .returning({ id: posts.id })
  const [rule] = await db
    .insert(commentRules)
    .values({ name: 'Shared posts check', postId: 'CHECK_RULE_MEDIA', postCaption: 'Price in DM', productId: two.id })
    .returning({ id: commentRules.id })
  const ownInbox = (await metaCredentials(db, 'instagram'))
    ? null
    : (
        await db
          .insert(inboxes)
          .values({
            channel: 'instagram',
            name: 'Shared posts check',
            externalAccountId: 'check-ig',
            config: { accessTokenEncrypted: encryptSecret('check') },
          })
          .returning({ id: inboxes.id })
      )[0]
  const [contact] = await db.insert(contacts).values({ name: 'Shared posts check' }).returning({ id: contacts.id })
  try {
    const posted = (a: Attachment[]) => a.filter((x) => x.post)

    const made = await withSharedPosts(
      db,
      message({ channel: 'instagram', type: 'post', shared: { mediaId: 'CHECK_MEDIA_1', caption: 'Dashain kurtas' } }),
      [{ type: 'post', url: '/uploads/check.jpg', mimeType: 'image/jpeg' }],
    )
    check(
      'a shared post made here: the shop’s, with the products it was for, on the same picture',
      made.length === 1 &&
        made[0]?.url === '/uploads/check.jpg' &&
        made[0].post?.ours === true &&
        made[0].post.caption === 'Dashain kurtas' &&
        made[0].post.products?.[0]?.id === one.id,
      JSON.stringify(made),
    )

    const pasted = posted(
      await withSharedPosts(
        db,
        message({ text: 'Is this available? https://instagram.com/reels/CHECKCODE1?igsh=abc123' }),
        [],
      ),
    )
    check(
      'the same post pasted as a link, however it was copied',
      pasted.length === 1 && pasted[0]?.post?.ours === true && pasted[0].post.products?.[0]?.id === one.id,
      JSON.stringify(pasted),
    )

    const watched = await withSharedPosts(
      db,
      message({ channel: 'instagram', type: 'post', shared: { mediaId: 'CHECK_RULE_MEDIA' } }),
      [],
    )
    check(
      'a post a comment rule watches: that rule’s product',
      watched[0]?.post?.ours === true &&
        watched[0].post.products?.[0]?.id === two.id &&
        watched[0].post.caption === 'Price in DM',
      JSON.stringify(watched),
    )

    const phone = posted(
      await withSharedPosts(db, message({ text: 'this one https://www.instagram.com/reel/CHECKPHONE/' }), []),
    )
    check(
      'a post from the phone: found among the account’s recent posts, with its caption',
      phone.length === 1 &&
        phone[0]?.post?.ours === true &&
        phone[0].post.caption === 'Blue saree, new in' &&
        phone[0].post.mediaId === 'CHECK_PHONE_MEDIA',
      JSON.stringify(phone),
    )

    const others = await withSharedPosts(
      db,
      message({ text: 'like https://www.instagram.com/p/SOMEONEELSE/ or https://example.com/kurta' }),
      [],
    )
    check('links that aren’t the shop’s add nothing', others.length === 0, JSON.stringify(others))

    const elsewhere = await withSharedPosts(
      db,
      message({ channel: 'instagram', type: 'post', shared: { mediaId: 'NOT_OURS', caption: 'Influencer look' } }),
      [{ type: 'post', url: '/uploads/other.jpg' }],
    )
    check(
      'someone else’s shared post: kept with its caption, not called the shop’s',
      elsewhere[0]?.post?.caption === 'Influencer look' && !elsewhere[0].post.ours && !elsewhere[0].post.products,
      JSON.stringify(elsewhere),
    )

    // 3. What the AI reads.
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('No inbox')
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact?.id ?? '' })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    await db.insert(messages).values({
      conversationId: chat.id,
      direction: 'inbound',
      senderType: 'contact',
      status: 'received',
      content: 'price?',
      attachments: [
        {
          ...made[0],
          type: 'post',
          photo: { kind: 'product', caption: 'red cotton kurta with white embroidery', text: null, payment: null },
        },
      ],
    })
    const line = (await chatHistory(db, chat.id)).at(-1)?.content ?? ''
    check(
      'the AI reads whose post it is, its caption, the products and what the picture shows',
      line.includes('shared the shop’s own post') &&
        line.includes('Caption: "Dashain kurtas"') &&
        line.includes(`The shop posted it for: ${one.name}`) &&
        line.includes('red cotton kurta') &&
        line.endsWith('price?'),
      line,
    )
  } finally {
    if (post) await db.delete(posts).where(eq(posts.id, post.id))
    if (rule) await db.delete(commentRules).where(eq(commentRules.id, rule.id))
    if (ownInbox) await db.delete(inboxes).where(eq(inboxes.id, ownInbox.id))
    if (contact) await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

globalThis.fetch = realFetch
const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./shared-posts.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
