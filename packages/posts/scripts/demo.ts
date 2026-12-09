/**
 * Fills the dev shop with sample posting data so every Posts tab has something to show: a Facebook Page, an Instagram
 * account and a Telegram channel (stand-ins that never post), five weeks of posts with daily likes and followers,
 * upcoming, waiting, draft and failed posts, and a few orders of posted products. Everything it adds is marked and
 * goes again with --remove. The browser tests use the same data.
 *
 *   npx tsx --env-file=../../.env scripts/demo.ts            add (first removing an earlier sample)
 *   npx tsx --env-file=../../.env scripts/demo.ts --remove   remove
 */
import {
  contacts,
  encryptSecret,
  eq,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  inShop,
  orderItems,
  orders,
  postAccountDays,
  postDays,
  posts,
  products,
  productVariants,
  sql,
  telegramBots,
  telegramChannels,
} from '@harbor/db'
import { log } from '@harbor/log'
import type { PostResult } from '@harbor/shared'

/** Marks what this script made: inbox ids, the channel's chat id, posts' external ids and the buyer's label. */
const MARK = 'demo'
const DAY = 86_400_000

const db = getDb()
const remove = process.argv.includes('--remove')

/** The same numbers every run, so screenshots compare. */
let seed = 7
const rand = () => {
  seed = (seed * 16807) % 2147483647
  return (seed - 1) / 2147483646
}

const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m where m.role = 'owner' order by m.created_at limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('The dev database needs a shop with an owner')

async function clear() {
  const demoInboxes = await db
    .select({ id: inboxes.id })
    .from(inboxes)
    .where(sql`${inboxes.externalAccountId} like ${`${MARK}-%`}`)
  const demoChannels = await db
    .select({ id: telegramChannels.id })
    .from(telegramChannels)
    .where(eq(telegramChannels.chatId, '-100900000001'))
  const accountIds = [...demoInboxes, ...demoChannels].map((a) => a.id)
  if (accountIds.length) {
    await db.delete(postAccountDays).where(inArray(postAccountDays.accountId, accountIds))
    await db.delete(postDays).where(inArray(postDays.accountId, accountIds))
    await db.delete(posts).where(
      sql`${posts.accountIds} && ${sql`array[${sql.join(
        accountIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}]`}`,
    )
  }
  const buyers = await db.select({ id: contacts.id }).from(contacts).where(sql`${MARK} = any(${contacts.labels})`)
  if (buyers.length) {
    await db.delete(orders).where(
      inArray(
        orders.contactId,
        buyers.map((b) => b.id),
      ),
    )
    await db.delete(contacts).where(
      inArray(
        contacts.id,
        buyers.map((b) => b.id),
      ),
    )
  }
  if (demoInboxes.length)
    await db.delete(inboxes).where(
      inArray(
        inboxes.id,
        demoInboxes.map((i) => i.id),
      ),
    )
  if (demoChannels.length) await db.delete(telegramChannels).where(eq(telegramChannels.chatId, '-100900000001'))
}

await inShop(shopId, async () => {
  await clear()
  if (remove) return log.info('Sample posting data removed')

  const { timezone, currency } = await getWorkspace(db)
  const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(d)
  const token = { accessTokenEncrypted: encryptSecret('demo-token') }
  const [page] = await db
    .insert(inboxes)
    .values({
      channel: 'messenger',
      name: 'Kurta House',
      externalAccountId: `${MARK}-page`,
      aiEnabled: false,
      config: token,
    })
    .returning({ id: inboxes.id })
  const [insta] = await db
    .insert(inboxes)
    .values({
      channel: 'instagram',
      name: '@kurtahouse',
      externalAccountId: `${MARK}-ig`,
      aiEnabled: false,
      config: token,
    })
    .returning({ id: inboxes.id })
  const [bot] = await db.select({ shopId: telegramBots.shopId }).from(telegramBots)
  const [channel] = bot
    ? await db
        .insert(telegramChannels)
        .values({ chatId: '-100900000001', title: 'Kurta House News', username: 'kurtahousenews', canPost: true })
        .returning({ id: telegramChannels.id })
    : []
  if (!page || !insta) throw new Error('Couldn’t add the sample accounts')
  const accounts = [
    { id: insta.id, channel: 'instagram' as const, followers: 3350, growth: 2.2, likes: 1 },
    { id: page.id, channel: 'facebook' as const, followers: 1170, growth: 0.4, likes: 0.3 },
    ...(channel ? [{ id: channel.id, channel: 'telegram' as const, followers: 220, growth: 0.3, likes: 0 }] : []),
  ]

  // Products with photos come first, so posts show pictures.
  const shopProducts = await db
    .select({ id: products.id, name: products.name, images: products.images })
    .from(products)
    .orderBy(sql`coalesce(array_length(${products.images}, 1), 0) desc`)
    .limit(8)
  const withPhoto = shopProducts.filter((p) => p.images.length)
  const photo = (i: number) => withPhoto[i % Math.max(withPhoto.length, 1)]?.images[0]

  // Followers: 40 days, growing a little each day, faster on weekends.
  const now = Date.now()
  for (const a of accounts) {
    let count = a.followers
    for (let back = 40; back >= 0; back--) {
      const at = new Date(now - back * DAY)
      const weekend = [5, 6].includes(at.getUTCDay())
      count += Math.round(a.growth * (weekend ? 2 : 1) * (0.5 + rand()))
      await db
        .insert(postAccountDays)
        .values({ accountId: a.id, channel: a.channel, day: dayOf(at), followers: count })
        .onConflictDoNothing()
    }
  }

  // Posted: about every other day for five weeks, at the hours shops post, each with its numbers per day.
  const words = [
    'New silk sarees are in. Soft, light and made for the festive season.',
    'How to drape a silk saree in under a minute.',
    'Weekend restock: kurtas in every size are back.',
    'Customer photo: Sita in the maroon saree. Thank you for sharing!',
    'The leather bag in blue is back in stock.',
    'Three ways to wear a cotton kurta to the office.',
    'Dashain gift sets, wrapped and ready.',
    'Behind the scenes: packing your orders today.',
  ]
  const hours = [9, 12, 18, 19, 20, 12, 18, 10]
  const postedIds: { id: string; at: Date; productId?: string }[] = []
  for (let back = 34, i = 0; back >= 1; back -= 2 + Math.round(rand()), i++) {
    const at = new Date(now - back * DAY)
    at.setUTCHours(hours[i % hours.length] as number, 0, 0, 0)
    at.setTime(at.getTime() - 5.75 * 3_600_000) // the shop's evening, not UTC's
    const reel = i % 3 === 1
    const targets = accounts.filter((a) =>
      i % 4 === 3 ? a.channel !== 'instagram' : a.channel !== 'telegram' || i % 2 === 0,
    )
    const product = shopProducts[i % shopProducts.length]
    const results: PostResult[] = targets.map((a) => ({
      accountId: a.id,
      channel: a.channel,
      externalId: `${MARK}_${i}_${a.channel}`,
      url: a.channel === 'telegram' ? `https://t.me/kurtahousenews/${100 + i}` : undefined,
      postedAt: at.toISOString(),
    }))
    const image = photo(i)
    const [row] = await db
      .insert(posts)
      .values({
        status: 'posted',
        caption: `${words[i % words.length]}\n\n#kurtahouse #kathmandu`,
        images: image ? [image] : [],
        accountIds: targets.map((a) => a.id),
        productIds: product ? [product.id] : [],
        scheduledAt: at,
        source: i % 3 === 0 ? 'ai' : 'user',
        note: i % 3 === 0 ? 'From the Plan posts routine' : '',
        approvedAt: at,
        results,
        statsAt: new Date(),
      })
      .returning({ id: posts.id })
    if (!row) continue
    postedIds.push({ id: row.id, at, productId: product?.id })
    // Running totals per day: most likes come in the first two days; reels and weekends do better.
    const weekend = [5, 6].includes(at.getUTCDay())
    for (const a of targets) {
      if (a.channel === 'telegram') continue
      const final = Math.round((reel ? 260 : 110) * a.likes * (weekend ? 1.4 : 1) * (0.6 + rand() * 0.8))
      const days = Math.min(Math.floor((now - at.getTime()) / DAY), 30)
      for (let k = 0; k <= days; k++) {
        const share = 1 - Math.exp(-(k + 1) / 1.6)
        await db.insert(postDays).values({
          postId: row.id,
          accountId: a.id,
          channel: a.channel,
          day: dayOf(new Date(at.getTime() + k * DAY)),
          likes: Math.round(final * share),
          comments: Math.round(final * 0.11 * share),
          saves: a.channel === 'instagram' ? Math.round(final * 0.06 * share) : null,
          shares: Math.round(final * 0.03 * share),
          views: Math.round(final * (reel ? 14 : 6) * share),
          reach: Math.round(final * 5 * share),
        })
      }
      results.forEach((r) => {
        if (r.accountId === a.id) r.stats = { likes: final, comments: Math.round(final * 0.11) }
      })
    }
    await db.update(posts).set({ results }).where(eq(posts.id, row.id))
  }

  // Orders of posted products a day or two after some posts.
  const [buyer] = await db
    .insert(contacts)
    .values({ name: 'Sample buyer', labels: [MARK] })
    .returning({ id: contacts.id })
  const [{ next }] = (
    await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  ).rows as [{ next: number }]
  let number = Number(next)
  for (const [i, p] of postedIds.entries()) {
    if (!buyer || !p.productId || i % 2) continue
    const [variant] = await db
      .select({ id: productVariants.id, price: productVariants.price, label: productVariants.label })
      .from(productVariants)
      .where(eq(productVariants.productId, p.productId))
      .limit(1)
    const product = shopProducts.find((s) => s.id === p.productId)
    if (!variant || !product) continue
    const quantity = 1 + (i % 3 === 0 ? 1 : 0)
    const total = Number(variant.price) * quantity
    const [order] = await db
      .insert(orders)
      .values({
        number: number++,
        contactId: buyer.id,
        status: 'confirmed',
        currency,
        subtotal: total,
        total,
        createdBy: 'ai',
        createdAt: new Date(p.at.getTime() + (1 + rand()) * DAY),
      })
      .returning({ id: orders.id })
    if (order)
      await db.insert(orderItems).values({
        orderId: order.id,
        variantId: variant.id,
        productName: product.name,
        variantLabel: variant.label,
        unitPrice: Number(variant.price),
        quantity,
      })
  }

  // This week: coming up, waiting for the owner, drafts and ideas with no time, and one that failed.
  const soon = (days: number, hour: number) => {
    const d = new Date(now + days * DAY)
    d.setUTCHours(hour, 0, 0, 0)
    d.setTime(d.getTime() - 5.75 * 3_600_000)
    return d
  }
  const ig = accounts[0]?.id as string
  const fb = accounts[1]?.id as string
  const tg = accounts[2]?.id
  await db.insert(posts).values([
    {
      status: 'scheduled',
      caption: 'How to drape a silk saree, part two.',
      images: photo(1) ? [photo(1) as string] : [],
      accountIds: [ig, fb],
      scheduledAt: soon(1, 12),
      approvedAt: new Date(),
    },
    {
      status: 'scheduled',
      caption: 'The leather bag in blue is back. Message us to order.',
      images: photo(0) ? [photo(0) as string] : [],
      accountIds: tg ? [fb, tg] : [fb],
      scheduledAt: soon(3, 10),
      approvedAt: new Date(),
    },
    {
      status: 'approval',
      source: 'ai',
      caption: 'Dashain is close. Our cotton kurta set comes in maroon, mustard and sea green, sizes S to XL.',
      images: photo(2) ? [photo(2) as string] : [],
      accountIds: [ig],
      scheduledAt: soon(0, 19),
      note: 'Kurta sets sold out last Dashain; three customers asked this week',
    },
    {
      status: 'approval',
      source: 'ai',
      caption: 'Weekend offer: free delivery inside the Ring Road.',
      images: photo(3) ? [photo(3) as string] : [],
      accountIds: [fb],
      scheduledAt: soon(2, 18),
      note: 'Posts at 6 PM on Fridays did best last month',
    },
    {
      status: 'draft',
      caption: 'Customer photo: Sita in the maroon saree.',
      images: photo(4) ? [photo(4) as string] : [],
      accountIds: [ig],
    },
    {
      status: 'draft',
      source: 'ai',
      caption: 'Customers keep asking for kids’ kurta sizes.',
      accountIds: [ig],
      note: 'Idea from chats: asked 3 times this week',
    },
    {
      status: 'draft',
      source: 'ai',
      caption: 'Draping reels got the most likes: make one for kurtas.',
      accountIds: [ig],
      note: 'Idea from last week’s posts',
    },
    {
      status: 'failed',
      caption: 'Tihar lights sale preview.',
      images: photo(5) ? [photo(5) as string] : [],
      accountIds: [ig],
      scheduledAt: new Date(now - 2 * DAY),
      approvedAt: new Date(now - 3 * DAY),
      results: [
        {
          accountId: ig,
          channel: 'instagram',
          error: 'Instagram couldn’t use this photo. Try a JPEG between 4:5 and 1.91:1.',
        },
      ],
    },
  ])
  log.info(
    `Sample posting data added: ${postedIds.length} posts went out, 8 more this week, ${accounts.length} accounts`,
  )
})
process.exit(0)
