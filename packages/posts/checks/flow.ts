import { log } from '@harbor/log'

/**
 * Checks the post flow on the dev database against a fake Meta: an AI post waits and isn't sent until approved,
 * an approved post goes out when due and records each account's result, a failed account is kept with Meta's words
 * and retrying doesn't post twice where it worked, a first comment follows the post (and a refused one leaves the
 * post posted, noted, not retried), and a wrong price stops a post. Then a Telegram channel: the shop's
 * bot made an admin of it adds it as an account, a post goes out there through a fake Telegram, and removing the
 * bot takes the account away. Its channels and posts are removed afterwards.
 *
 *   pnpm --filter @harbor/posts check:flow
 */
let fail = false
let busy = false
let commentFails = false
const sent: string[] = []
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  sent.push(`${request.method} ${new URL(request.url).pathname}`)
  if (request.url.includes('/getChatMemberCount')) return Response.json({ ok: true, result: 230 })
  if (request.url.includes('/bot')) return Response.json({ ok: true, result: { message_id: 7 } })
  if (request.url.includes('reactions.summary'))
    return Response.json({ reactions: { summary: { total_count: 12 } }, comments: { summary: { total_count: 3 } } })
  if (request.url.includes('fields=followers_count')) return Response.json({ followers_count: 1200 })
  if (commentFails && request.url.endsWith('/comments'))
    return Response.json({ error: { message: 'Comments are off for this post' } }, { status: 400 })
  if (fail) return Response.json({ error: { message: 'Token expired' } }, { status: 400 })
  if (busy) return Response.json({ error: { message: 'Slow down' } }, { status: 429 })
  if (request.method === 'GET') return Response.json({ permalink_url: 'https://www.facebook.com/p/1' })
  return Response.json({ id: `fb_${sent.length}` })
}) as typeof fetch

const {
  encryptSecret,
  eq,
  getDb,
  inShop,
  inboxes,
  postAccountDays,
  postDays,
  posts,
  productVariants,
  products,
  shopEvents,
  sql,
  telegramBots,
  telegramChannelChanged,
  telegramChannels,
} = await import('@harbor/db')
const {
  approvePost,
  draftAiPost,
  postAccounts,
  publishDuePosts,
  refreshPostStats,
  retryPost,
  saveFollowers,
  savePost,
  warnDisconnected,
} = await import('../src/service.ts')
const { postInsights } = await import('../src/insights.ts')

const db = getDb()
const eventsOf = async (id: string) =>
  (await db.select({ type: shopEvents.type }).from(shopEvents).where(eq(shopEvents.subjectId, id))).map((e) => e.type)
let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

log.info('# Post flow checks\n')
const { rows } = await db.execute<{ shop_id: string; user_id: string }>(sql`
  select m.organization_id as shop_id, m.user_id from members m where m.role = 'owner' limit 1`)
const shop = rows[0]
if (!shop) throw new Error('The dev database needs a shop with an owner')
await inShop(shop.shop_id, async () => {
  const [inbox] = await db
    .insert(inboxes)
    .values({
      channel: 'messenger',
      name: 'Check Page',
      externalAccountId: `check-page-${Date.now()}`,
      aiEnabled: false,
      config: { accessTokenEncrypted: encryptSecret('check-token') },
    })
    .returning({ id: inboxes.id })
  if (!inbox) return
  const ids: string[] = []
  try {
    const base = {
      caption: 'New kurtas are in',
      captions: {},
      firstComment: '',
      photoNotes: {},
      images: [],
      accountIds: [inbox.id],
      productIds: [],
      scheduledAt: null,
    }
    const drafted = await draftAiPost(db, { ...base, note: 'New arrivals' })
    if (drafted.post) ids.push(drafted.post.id)
    check('an AI post waits for approval', drafted.post?.status === 'approval')
    await publishDuePosts(db)
    check('it isn’t sent before approval', sent.length === 0)

    const approved = await approvePost(db, drafted.post?.id as string, shop.user_id)
    check('approving schedules it', approved.status === 'scheduled')
    await publishDuePosts(db)
    const [done] = await db.select().from(posts).where(eq(posts.id, approved.id))
    check(
      'when due it goes out and records the account’s post and link',
      done?.status === 'posted' &&
        done.results[0]?.externalId === 'fb_1' &&
        done.results[0]?.url === 'https://www.facebook.com/p/1',
      JSON.stringify(done?.results),
    )
    const events = await eventsOf(approved.id)
    check(
      'approving and posting tell routines and webhooks',
      events.includes('post.scheduled') && events.includes('post.published'),
      events.join(', '),
    )
    sent.length = 0
    await publishDuePosts(db)
    check('a posted post is never sent again', sent.length === 0)

    await refreshPostStats(db)
    const [day] = await db.select().from(postDays).where(eq(postDays.postId, approved.id))
    check(
      'reading a post’s numbers saves the day’s likes and comments',
      day?.likes === 12 && day.comments === 3,
      JSON.stringify(day),
    )
    await db.delete(postAccountDays).where(eq(postAccountDays.accountId, inbox.id))
    await saveFollowers(db)
    await saveFollowers(db)
    const followers = await db.select().from(postAccountDays).where(eq(postAccountDays.accountId, inbox.id))
    check('followers are saved once a day', followers.length === 1 && followers[0]?.followers === 1200)
    const insights = await postInsights(db, '7d')
    const mineThere = insights.accounts.find((a) => a.accountId === inbox.id)
    check(
      'Insights counts the post, its likes and the account’s followers',
      insights.totals.likes.now >= 12 &&
        mineThere?.posts === 1 &&
        mineThere.likes === 12 &&
        mineThere.followers === 1200,
      JSON.stringify(mineThere),
    )
    const edited = await savePost(db, { ...base, action: 'draft' }, shop.user_id, approved.id).then(
      () => null,
      (err: Error) => err,
    )
    check('a post that went out can’t be edited', /already went out/.test(edited?.message ?? ''), edited?.message)

    fail = true
    const mine = await savePost(db, { ...base, action: 'now' }, shop.user_id)
    ids.push(mine.id)
    await publishDuePosts(db)
    const [broken] = await db.select().from(posts).where(eq(posts.id, mine.id))
    check(
      'a refused post is failed, with Meta’s words',
      broken?.status === 'failed' && /Token expired/.test(broken.results[0]?.error ?? ''),
    )
    check('a failed post tells routines and webhooks', (await eventsOf(mine.id)).includes('post.failed'))
    fail = false
    await retryPost(db, mine.id)
    await publishDuePosts(db)
    const [fixed] = await db.select().from(posts).where(eq(posts.id, mine.id))
    check('trying again posts it', fixed?.status === 'posted' && Boolean(fixed.results[0]?.externalId))

    busy = true
    const later = await savePost(db, { ...base, action: 'now' }, shop.user_id)
    ids.push(later.id)
    await publishDuePosts(db)
    const [waiting] = await db.select().from(posts).where(eq(posts.id, later.id))
    check(
      'a post the app said slow down to goes again in 10 minutes, not failed',
      waiting?.status === 'scheduled' &&
        waiting.results[0]?.tries === 1 &&
        (waiting.scheduledAt?.getTime() ?? 0) > Date.now() + 9 * 60_000,
      JSON.stringify(waiting?.results),
    )
    for (let i = 0; i < 2; i++) {
      await db.update(posts).set({ scheduledAt: new Date() }).where(eq(posts.id, later.id))
      await publishDuePosts(db)
    }
    const [gaveUp] = await db.select().from(posts).where(eq(posts.id, later.id))
    check('after 3 tries it fails and tells the team', gaveUp?.status === 'failed', JSON.stringify(gaveUp?.results))
    busy = false

    const [product] = await db
      .select({ id: products.id, price: productVariants.price })
      .from(products)
      .innerJoin(productVariants, eq(productVariants.productId, products.id))
      .limit(1)
    if (product) {
      const wrong = await savePost(
        db,
        { ...base, caption: `Only Rs ${product.price + 1}`, productIds: [product.id], action: 'now' },
        shop.user_id,
      ).then(
        () => null,
        (err: Error) => err,
      )
      check(
        'a price that isn’t the catalogue’s stops the post',
        /isn’t the price/.test(wrong?.message ?? ''),
        wrong?.message,
      )
      const right = await savePost(
        db,
        { ...base, caption: `Only Rs ${product.price}`, productIds: [product.id], action: 'draft' },
        shop.user_id,
      )
      ids.push(right.id)
      check('the catalogue price is fine', right.status === 'draft')
    }

    const withComment = { ...base, firstComment: '#kurta #newin', action: 'now' as const }
    const commented = await savePost(db, withComment, shop.user_id)
    ids.push(commented.id)
    sent.length = 0
    await publishDuePosts(db)
    const [c1] = await db.select().from(posts).where(eq(posts.id, commented.id))
    check(
      'a first comment goes under the post it published',
      c1?.status === 'posted' &&
        sent.some((s) => s.startsWith('POST') && s.endsWith(`/${c1.results[0]?.externalId}/comments`)),
      sent.join(', '),
    )
    commentFails = true
    const refused = await savePost(db, withComment, shop.user_id)
    ids.push(refused.id)
    await publishDuePosts(db)
    const [c2] = await db.select().from(posts).where(eq(posts.id, refused.id))
    check(
      'a refused first comment leaves the post posted, with the app’s words noted',
      c2?.status === 'posted' &&
        Boolean(c2.results[0]?.externalId) &&
        c2.results[0]?.commentError?.includes('Comments are off') === true,
      JSON.stringify(c2?.results),
    )
    sent.length = 0
    await publishDuePosts(db)
    check('...and nothing is tried again', sent.length === 0)
    commentFails = false

    // A Telegram channel, through the shop's bot (a stand-in one when the shop has none).
    const [hadBot] = await db.select({ shopId: telegramBots.shopId }).from(telegramBots)
    if (!hadBot)
      await db
        .insert(telegramBots)
        .values({ tokenEncrypted: encryptSecret('1:check'), botId: '1', username: 'check_bot' })
    const chat = { id: -100_123_456, type: 'channel', title: 'Check channel', username: 'checkchannel' }
    try {
      await telegramChannelChanged(db, { chat, new_chat_member: { status: 'administrator', can_post_messages: true } })
      const channel = (await postAccounts(db)).find((a) => a.channel === 'telegram' && a.name === 'Check channel')
      check('making the bot an admin adds the channel as an account', Boolean(channel && !channel.problem))
      sent.length = 0
      const tgPost = await savePost(
        db,
        { ...base, accountIds: [channel?.accountId as string], action: 'now' },
        shop.user_id,
      )
      ids.push(tgPost.id)
      await publishDuePosts(db)
      const [out] = await db.select().from(posts).where(eq(posts.id, tgPost.id))
      check(
        'a post goes out in the channel through the bot, with a link',
        out?.status === 'posted' &&
          sent.some((s) => s.endsWith('/sendMessage')) &&
          out.results[0]?.channel === 'telegram' &&
          out.results[0]?.url === 'https://t.me/checkchannel/7',
        JSON.stringify(out?.results),
      )
      await telegramChannelChanged(db, { chat, new_chat_member: { status: 'administrator', can_post_messages: false } })
      check(
        'without the right to post, it says so',
        (await postAccounts(db)).some((a) => a.name === 'Check channel' && /post messages/.test(a.problem ?? '')),
      )
      const soon = await savePost(
        db,
        { ...base, accountIds: [channel?.accountId as string], action: 'draft' },
        shop.user_id,
      )
      ids.push(soon.id)
      await db
        .update(posts)
        .set({ status: 'scheduled', scheduledAt: new Date(Date.now() + 30 * 60_000) })
        .where(eq(posts.id, soon.id))
      const first = await warnDisconnected(db)
      const second = await warnDisconnected(db)
      check('a post due within the hour on an account that can’t post warns the team once', first === 1 && second === 0)
      await telegramChannelChanged(db, { chat, new_chat_member: { status: 'left' } })
      check(
        'removing the bot takes the channel away',
        !(await postAccounts(db)).some((a) => a.name === 'Check channel'),
      )
    } finally {
      await db.delete(telegramChannels).where(eq(telegramChannels.chatId, String(chat.id)))
      if (!hadBot) await db.delete(telegramBots).where(eq(telegramBots.botId, '1'))
    }
  } finally {
    for (const id of ids) {
      await db.delete(shopEvents).where(eq(shopEvents.subjectId, id))
      await db.delete(posts).where(eq(posts.id, id))
    }
    await db.delete(postAccountDays).where(eq(postAccountDays.accountId, inbox.id))
    await db.delete(inboxes).where(eq(inboxes.id, inbox.id))
  }
})
log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
