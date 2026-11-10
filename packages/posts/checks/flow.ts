import { log } from '@omni/log'

/**
 * Checks the post flow on the dev database against a fake Meta: an AI post waits and isn't sent until approved,
 * an approved post goes out when due and records each account's result, a failed account is kept with Meta's words
 * and retrying doesn't post twice where it worked, and a wrong price stops a post. Its channel and posts are
 * removed afterwards.
 *
 *   pnpm --filter @omni/posts check:flow
 */
let fail = false
const sent: string[] = []
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  sent.push(`${request.method} ${new URL(request.url).pathname}`)
  if (fail) return Response.json({ error: { message: 'Token expired' } }, { status: 400 })
  if (request.method === 'GET') return Response.json({ permalink_url: 'https://www.facebook.com/p/1' })
  return Response.json({ id: `fb_${sent.length}` })
}) as typeof fetch

const { encryptSecret, eq, getDb, inShop, inboxes, posts, productVariants, products, sql } = await import('@omni/db')
const { approvePost, draftAiPost, publishDuePosts, retryPost, savePost } = await import('../src/service.ts')

const db = getDb()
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
      images: [],
      inboxIds: [inbox.id],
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
    sent.length = 0
    await publishDuePosts(db)
    check('a posted post is never sent again', sent.length === 0)

    fail = true
    const mine = await savePost(db, { ...base, action: 'now' }, shop.user_id)
    ids.push(mine.id)
    await publishDuePosts(db)
    const [broken] = await db.select().from(posts).where(eq(posts.id, mine.id))
    check(
      'a refused post is failed, with Meta’s words',
      broken?.status === 'failed' && /Token expired/.test(broken.results[0]?.error ?? ''),
    )
    fail = false
    await retryPost(db, mine.id)
    await publishDuePosts(db)
    const [fixed] = await db.select().from(posts).where(eq(posts.id, mine.id))
    check('trying again posts it', fixed?.status === 'posted' && Boolean(fixed.results[0]?.externalId))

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
  } finally {
    for (const id of ids) await db.delete(posts).where(eq(posts.id, id))
    await db.delete(inboxes).where(eq(inboxes.id, inbox.id))
  }
})
log.info(`\n${passed}/${total} passed`)
process.exit(passed === total ? 0 : 1)
