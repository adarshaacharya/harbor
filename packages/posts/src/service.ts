import {
  addShopEvent,
  and,
  type Db,
  decryptSecret,
  desc,
  encryptSecret,
  eq,
  getWorkspace,
  gte,
  inArray,
  inboxes,
  inShop,
  isNull,
  lt,
  lte,
  metaCredentials,
  notifyTeam,
  or,
  postAccountDays,
  postAccounts as postAccountRows,
  postDays,
  posts,
  products,
  productVariants,
  sql,
  telegramBots,
  telegramChannels,
  users,
} from '@harbor/db'
import { env } from '@harbor/env'
import { log } from '@harbor/log'
import {
  captionFor,
  type Post,
  type PostAccount,
  type PostAccountBody,
  type PostBody,
  type PostChannel,
  type PostResult,
  postProblems,
  wrongCaptionPrices,
} from '@harbor/shared'
import { publicLink, readUpload } from '@harbor/storage'
import {
  facebookPage,
  instagramAccount,
  type PostPhoto,
  PublishError,
  type PublishPlug,
  telegramChannel,
} from './index.ts'
import { type PinterestKeys, pinterestBoard, pinterestProfile } from './pinterest.ts'
import { refreshThreadsToken, threadsAccount, threadsProfile } from './threads.ts'
import { type XKeys, xAccount, xProfile } from './x.ts'

/** Tells routines and webhooks a post was scheduled, went out or couldn't, by its first words. */
function postEvent(db: Db, type: 'post.scheduled' | 'post.published' | 'post.failed', row: Row, detail = '') {
  const words = row.caption.split('\n')[0]?.slice(0, 80) || 'A post with photos'
  return addShopEvent(db, { type, subjectId: row.id, summary: detail ? `${words}: ${detail}` : words })
}

/** Something about a post the owner can fix, in their words. */
export class PostProblem extends Error {}

type Row = typeof posts.$inferSelect

/** A Messenger channel posts on its Facebook Page; an Instagram channel on that account. */
const CHANNEL_OF: Record<string, PostChannel> = { messenger: 'facebook', instagram: 'instagram' }

/**
 * The accounts the shop can post to: its connected Messenger (Page) and Instagram channels, and the Telegram channels
 * its bot is an admin of.
 */
export async function postAccounts(db: Db): Promise<PostAccount[]> {
  const [rows, channels, [bot], keyed] = await Promise.all([
    db
      .select({ id: inboxes.id, channel: inboxes.channel, name: inboxes.name, config: inboxes.config })
      .from(inboxes)
      .where(inArray(inboxes.channel, ['messenger', 'instagram'])),
    db.select().from(telegramChannels).orderBy(telegramChannels.title),
    db.select({ shopId: telegramBots.shopId }).from(telegramBots),
    db
      .select({
        id: postAccountRows.id,
        network: postAccountRows.network,
        name: postAccountRows.name,
        problem: postAccountRows.problem,
      })
      .from(postAccountRows)
      .orderBy(postAccountRows.createdAt),
  ])
  const local = !publicLink('/uploads/x.jpg')
  const telegram = channels.map((c): PostAccount => {
    const problem = !bot
      ? 'Connect your Telegram bot in Settings'
      : !c.canPost
        ? 'Let your bot post messages in this channel'
        : undefined
    return { accountId: c.id, channel: 'telegram', name: c.title, ...(problem ? { problem } : {}) }
  })
  const meta = rows.map((r) => {
    const channel = CHANNEL_OF[r.channel] as PostChannel
    const config = r.config as { accessTokenEncrypted?: string; problem?: string }
    const problem = !config.accessTokenEncrypted
      ? 'Add its token in Settings → Channels'
      : config.problem
        ? 'Reconnect it in Settings → Channels'
        : channel === 'instagram' && local
          ? 'Needs the app on a public address'
          : undefined
    return { accountId: r.id, channel, name: r.name, ...(problem ? { problem } : {}) }
  })
  const own = keyed.map((r): PostAccount => {
    const problem = r.problem ?? (r.network === 'threads' && local ? 'Needs the app on a public address' : undefined)
    return { accountId: r.id, channel: r.network, name: r.name, ownKeys: true, ...(problem ? { problem } : {}) }
  })
  return [...meta, ...telegram, ...own]
}

type SavedKeys =
  | { network: 'threads'; accessToken: string; userId: string; refreshedAt?: string }
  | ({ network: 'x' } & XKeys)
  | ({ network: 'pinterest' } & PinterestKeys)

/** The app account behind pasted keys, checked with the app; for Pinterest also the boards to pick from. */
export async function checkPostAccount(body: PostAccountBody) {
  try {
    if (body.network === 'threads') {
      const p = await threadsProfile(body.accessToken)
      return { externalId: p.id, name: p.name || `@${p.username}`, handle: p.username }
    }
    if (body.network === 'x') {
      const p = await xProfile(body)
      return { externalId: p.id, name: p.name, handle: p.username }
    }
    const p = await pinterestProfile(body)
    return {
      externalId: p.username,
      name: p.business_name || p.username,
      handle: p.username,
      boards: p.boards.map((b) => ({ id: b.id, name: b.name })),
    }
  } catch (err) {
    throw new PostProblem(err instanceof Error ? err.message : 'The app didn’t accept these keys')
  }
}

/** Saves an account from pasted keys once the app accepts them; adding the same account again updates its keys. */
export async function connectPostAccount(db: Db, body: PostAccountBody) {
  const found = await checkPostAccount(body)
  let settings: { boardId?: string; boardName?: string } = {}
  if (body.network === 'pinterest') {
    const board = found.boards?.find((b) => b.id === body.boardId)
    if (!board) throw new PostProblem('Pick a board for the pins')
    settings = { boardId: board.id, boardName: board.name }
  }
  const keys: SavedKeys =
    body.network === 'threads'
      ? { network: 'threads', accessToken: body.accessToken, userId: found.externalId }
      : body.network === 'x'
        ? {
            network: 'x',
            apiKey: body.apiKey,
            apiSecret: body.apiSecret,
            accessToken: body.accessToken,
            accessSecret: body.accessSecret,
          }
        : { network: 'pinterest', appId: body.appId, appSecret: body.appSecret }
  const values = {
    network: body.network,
    externalId: found.externalId,
    name: found.name,
    handle: found.handle,
    credentialsEncrypted: encryptSecret(JSON.stringify(keys)),
    settings,
    problem: null,
  }
  const [row] = await db
    .insert(postAccountRows)
    .values(values)
    .onConflictDoUpdate({
      target: [postAccountRows.shopId, postAccountRows.network, postAccountRows.externalId],
      set: { ...values, updatedAt: new Date() },
    })
    .returning({ id: postAccountRows.id, name: postAccountRows.name })
  return row
}

/** Removes an account added with keys. Posts already out stay where they were posted. */
export async function removePostAccount(db: Db, id: string) {
  await db.delete(postAccountRows).where(eq(postAccountRows.id, id))
}

/**
 * Keeps each Threads token alive: a token lasts 60 days and can be renewed once it's a day old, so each one is
 * renewed weekly. A refused one is marked for the owner to paste again.
 */
export async function refreshThreadsTokens(db: Db) {
  const rows = await db.select().from(postAccountRows).where(eq(postAccountRows.network, 'threads'))
  for (const row of rows) {
    const keys = JSON.parse(decryptSecret(row.credentialsEncrypted)) as Extract<SavedKeys, { network: 'threads' }>
    const last = keys.refreshedAt ? Date.parse(keys.refreshedAt) : row.updatedAt.getTime()
    if (Date.now() - last < 7 * 86_400_000) continue
    try {
      const fresh = await refreshThreadsToken(keys.accessToken)
      const next = { ...keys, accessToken: fresh.access_token, refreshedAt: new Date().toISOString() }
      await db
        .update(postAccountRows)
        .set({ credentialsEncrypted: encryptSecret(JSON.stringify(next)), problem: null })
        .where(eq(postAccountRows.id, row.id))
    } catch (err) {
      if (err instanceof PublishError && !err.again)
        await db
          .update(postAccountRows)
          .set({ problem: 'Threads stopped taking its token. Add the account again with a new one.' })
          .where(eq(postAccountRows.id, row.id))
    }
  }
}

/** Prices of the products a post shows: their sizes, so a caption can't state a price the catalogue doesn't have. */
async function productPrices(db: Db, productIds: string[]) {
  if (!productIds.length) return []
  const rows = await db
    .select({ price: productVariants.price })
    .from(productVariants)
    .where(inArray(productVariants.productId, productIds))
  return rows.map((r) => r.price)
}

/**
 * What stops a post from going out: each app's rules, accounts that can't post, and prices in the words that
 * aren't the shown products' prices. The same check runs when it's saved, approved and published.
 */
export async function checkPost(
  db: Db,
  post: Pick<Row, 'caption' | 'captions' | 'images' | 'accountIds' | 'productIds'> & {
    firstComment?: string
    video?: string | null
  },
): Promise<string[]> {
  const accounts = await postAccounts(db)
  const chosen = post.accountIds.map((id) => accounts.find((a) => a.accountId === id))
  const problems = postProblems(
    post,
    chosen.flatMap((a) => (a ? [a.channel] : [])),
  )
  if (chosen.some((a) => !a)) problems.push('One of the accounts is no longer connected')
  for (const a of chosen) if (a?.problem) problems.push(`${a.name}: ${a.problem}`)
  const prices = await productPrices(db, post.productIds)
  const words = [post.caption, ...Object.values(post.captions), post.firstComment ?? ''].join('\n')
  const wrong = wrongCaptionPrices(words, prices)
  if (wrong.length) {
    problems.push(
      post.productIds.length
        ? `The words say ${wrong.join(', ')}, which isn’t the price of the products shown`
        : 'The words mention a price: pick the products it’s for, so it can be checked',
    )
  }
  return problems
}

async function toPosts(db: Db, rows: Row[]): Promise<Post[]> {
  const productIds = [...new Set(rows.flatMap((r) => r.productIds))]
  const userIds = [...new Set(rows.flatMap((r) => (r.approvedByUserId ? [r.approvedByUserId] : [])))]
  const [named, people] = await Promise.all([
    productIds.length
      ? db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds))
      : [],
    userIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [],
  ])
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    caption: r.caption,
    captions: r.captions,
    firstComment: r.firstComment,
    images: r.images,
    video: r.video,
    photoNotes: r.photoNotes,
    accountIds: r.accountIds,
    products: r.productIds.flatMap((id) => named.filter((p) => p.id === id)),
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    source: r.source,
    note: r.note,
    approvedBy: people.find((p) => p.id === r.approvedByUserId)?.name ?? null,
    results: r.results,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }))
}

/** The shop's posts: waiting and upcoming first by time, then the latest posted. */
export async function listPosts(db: Db) {
  const rows = await db
    .select()
    .from(posts)
    .where(
      or(
        inArray(posts.status, ['draft', 'approval', 'scheduled', 'publishing', 'failed']),
        gte(posts.updatedAt, new Date(Date.now() - 90 * 86_400_000)),
      ),
    )
    .orderBy(desc(posts.scheduledAt), desc(posts.createdAt))
    .limit(300)
  return toPosts(db, rows)
}

export async function getPost(db: Db, id: string) {
  const [row] = await db.select().from(posts).where(eq(posts.id, id))
  return row ? (await toPosts(db, [row]))[0] : undefined
}

const EDITABLE = ['draft', 'approval', 'scheduled', 'failed'] as const

/**
 * Saves the owner's post from the composer. A draft is kept as written; scheduling or posting now checks it first
 * and counts as the owner's approval. A post that went out (or is going out) can't be changed.
 */
export async function savePost(db: Db, body: PostBody, userId: string, id?: string) {
  const values = {
    caption: body.caption,
    captions: body.captions,
    firstComment: body.firstComment,
    images: body.images,
    video: body.video ?? null,
    // Only the photos the post still has.
    photoNotes: Object.fromEntries(Object.entries(body.photoNotes).filter(([path]) => body.images.includes(path))),
    accountIds: body.accountIds,
    productIds: body.productIds,
  }
  if (id) {
    const [current] = await db.select({ status: posts.status }).from(posts).where(eq(posts.id, id))
    if (!current) throw new PostProblem('That post is gone')
    if (!(EDITABLE as readonly string[]).includes(current.status)) throw new PostProblem('This post already went out')
  }
  let schedule: Partial<Row> = {
    status: 'draft',
    approvedAt: null,
    approvedByUserId: null,
    scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
  }
  if (body.action !== 'draft') {
    const problems = await checkPost(db, values)
    if (problems.length) throw new PostProblem(problems.join('. '))
    const at = body.action === 'now' || !body.scheduledAt ? new Date() : new Date(body.scheduledAt)
    schedule = { status: 'scheduled', scheduledAt: at, approvedAt: new Date(), approvedByUserId: userId }
  }
  const [row] = id
    ? await db
        .update(posts)
        .set({ ...values, ...schedule, updatedAt: new Date() })
        // Not once the worker has claimed it to send.
        .where(and(eq(posts.id, id), inArray(posts.status, [...EDITABLE])))
        .returning()
    : await db
        .insert(posts)
        .values({ ...values, ...schedule, createdByUserId: userId })
        .returning()
  if (!row) throw new PostProblem(id ? 'This post already went out' : 'Couldn’t save the post')
  if (row.status === 'scheduled') await postEvent(db, 'post.scheduled', row)
  return (await toPosts(db, [row]))[0] as Post
}

/**
 * A post the AI wrote, waiting for the owner: it never goes out until someone approves it, and its time passing
 * without an answer means no. Checked like any post, so the owner only sees ones that could go out.
 */
export async function draftAiPost(
  db: Db,
  input: Pick<PostBody, 'caption' | 'captions' | 'images' | 'accountIds' | 'productIds' | 'scheduledAt'> & {
    firstComment?: string
    note: string
    routineId?: string
  },
) {
  const values = {
    caption: input.caption,
    captions: input.captions,
    firstComment: input.firstComment ?? '',
    images: input.images,
    accountIds: input.accountIds,
    productIds: input.productIds,
  }
  const problems = await checkPost(db, values)
  if (problems.length) return { problems }
  const [row] = await db
    .insert(posts)
    .values({
      ...values,
      status: 'approval',
      source: 'ai',
      note: input.note,
      scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
      routineId: input.routineId ?? null,
    })
    .returning()
  if (!row) return { problems: ['Couldn’t save the post'] }
  return { post: (await toPosts(db, [row]))[0] as Post }
}

/** The owner's yes to a post the AI wrote: checked again (prices may have changed), then it goes out at its time. */
export async function approvePost(db: Db, id: string, userId: string, scheduledAt?: string | null) {
  const [row] = await db.select().from(posts).where(eq(posts.id, id))
  if (!row) throw new PostProblem('That post is gone')
  if (row.status !== 'approval') throw new PostProblem('Someone already decided this one')
  const problems = await checkPost(db, row)
  if (problems.length) throw new PostProblem(problems.join('. '))
  const wanted = scheduledAt !== undefined ? scheduledAt && new Date(scheduledAt) : row.scheduledAt
  // A suggested time that passed while it waited goes out now that it's approved.
  const at = wanted && wanted.getTime() > Date.now() ? wanted : new Date()
  const [updated] = await db
    .update(posts)
    .set({
      status: 'scheduled',
      scheduledAt: at,
      approvedAt: new Date(),
      approvedByUserId: userId,
      updatedAt: new Date(),
    })
    .where(and(eq(posts.id, id), eq(posts.status, 'approval')))
    .returning()
  if (!updated) throw new PostProblem('Someone already decided this one')
  await postEvent(db, 'post.scheduled', updated)
  return (await toPosts(db, [updated]))[0] as Post
}

/**
 * Moves a post to another time from the calendar. A draft or idea gets a time and stays a draft; one waiting for the
 * owner keeps waiting at its new suggested time; a scheduled one goes out at the new time (it was already approved).
 */
export async function movePost(db: Db, id: string, at: Date) {
  if (at.getTime() < Date.now() - 60_000) throw new PostProblem('Pick a time that hasn’t passed')
  const [row] = await db
    .update(posts)
    .set({ scheduledAt: at, connectionWarnedAt: null, updatedAt: new Date() })
    .where(and(eq(posts.id, id), inArray(posts.status, ['draft', 'approval', 'scheduled'])))
    .returning()
  if (!row) throw new PostProblem('This post can’t be moved now')
  if (row.status === 'scheduled') await postEvent(db, 'post.scheduled', row)
  return (await toPosts(db, [row]))[0] as Post
}

/** Tries the accounts a post couldn't reach again; the ones it reached aren't posted twice. */
export async function retryPost(db: Db, id: string) {
  const [row] = await db
    .update(posts)
    .set({ status: 'scheduled', scheduledAt: new Date(), updatedAt: new Date() })
    .where(and(eq(posts.id, id), eq(posts.status, 'failed')))
    .returning()
  if (!row) throw new PostProblem('Only a post that failed can be tried again')
  return (await toPosts(db, [row]))[0] as Post
}

/** Removes a post from the app. One that went out stays where it was posted. */
export async function deletePost(db: Db, id: string) {
  const [row] = await db.select({ status: posts.status }).from(posts).where(eq(posts.id, id))
  if (row?.status === 'publishing') throw new PostProblem('It’s going out right now; try again in a minute')
  await db.delete(posts).where(eq(posts.id, id))
}

/** The plug for one of the shop's accounts, with its saved token; null when it can't post. */
async function plugFor(db: Db, accountId: string): Promise<PublishPlug | null> {
  const [channel] = await db.select().from(telegramChannels).where(eq(telegramChannels.id, accountId))
  if (channel) {
    const [bot] = await db.select({ tokenEncrypted: telegramBots.tokenEncrypted }).from(telegramBots)
    if (!bot || !channel.canPost) return null
    return telegramChannel({
      apiUrl: env.TELEGRAM_API_URL,
      token: decryptSecret(bot.tokenEncrypted),
      chatId: channel.chatId,
      username: channel.username,
    })
  }
  const [own] = await db.select().from(postAccountRows).where(eq(postAccountRows.id, accountId))
  if (own) return keyedPlug(own)
  return metaPlug(db, accountId)
}

/** A Threads, X or Pinterest account, with the keys the owner pasted. */
function keyedPlug(row: typeof postAccountRows.$inferSelect): PublishPlug | null {
  if (row.problem) return null
  const keys = JSON.parse(decryptSecret(row.credentialsEncrypted)) as SavedKeys
  const handle = row.handle ?? row.name
  if (keys.network === 'threads')
    return threadsAccount({ userId: keys.userId, accessToken: keys.accessToken, username: handle })
  if (keys.network === 'x') return xAccount({ ...keys, username: handle })
  if (!row.settings.boardId) return null
  return pinterestBoard({ ...keys, boardId: row.settings.boardId, username: handle })
}

/** A Messenger inbox posts on its Facebook Page, an Instagram one on that account, with the channel's token. */
async function metaPlug(db: Db, inboxId: string): Promise<PublishPlug | null> {
  const [inbox] = await db
    .select({ channel: inboxes.channel, accountId: inboxes.externalAccountId })
    .from(inboxes)
    .where(eq(inboxes.id, inboxId))
  const channel = inbox && CHANNEL_OF[inbox.channel]
  if (!inbox || !channel) return null
  const credentials = await metaCredentials(db, inbox.channel as 'messenger' | 'instagram', inbox.accountId)
  if (!credentials) return null
  const account = {
    accountId: inbox.accountId,
    accessToken: credentials.accessToken,
    graphVersion: env.META_GRAPH_VERSION,
  }
  return channel === 'facebook' ? facebookPage(account) : instagramAccount(account)
}

const photosOf = (paths: string[], notes: Row['photoNotes']): Promise<PostPhoto[]> =>
  Promise.all(
    paths.map(async (path) => {
      const { bytes, mimeType } = await readUpload(path)
      const alt = notes[path]?.alt.trim()
      return { bytes, type: mimeType, url: publicLink(path), ...(alt ? { alt } : {}) }
    }),
  )

/**
 * Sends one due post to each of its accounts, once: an account it already reached is skipped, and a failure is
 * kept with Meta's words for the owner to fix and try again; nothing is retried on its own.
 */
async function publishPost(db: Db, row: Row) {
  const results: PostResult[] = [...row.results]
  const photos = await photosOf(row.images, row.photoNotes).catch(() => null)
  const video = row.video
    ? await photosOf([row.video], {}).then(
        (v) => v[0] ?? null,
        () => null,
      )
    : undefined
  for (const accountId of row.accountIds) {
    const done = results.find((r) => r.accountId === accountId && r.externalId)
    if (done) continue
    const plug = await plugFor(db, accountId)
    const at = results.findIndex((r) => r.accountId === accountId)
    const channel = plug?.channel ?? 'facebook'
    let result: PostResult
    if (!plug) result = { accountId, channel, error: 'This account is no longer connected' }
    else if (!photos) result = { accountId, channel, error: 'A photo is missing from storage' }
    else if (video === null) result = { accountId, channel, error: 'The video is missing from storage' }
    else {
      try {
        const published = await plug.publish({ caption: captionFor(row, plug.channel), photos, video })
        result = { accountId, channel, ...published, postedAt: new Date().toISOString() }
        // The post is out either way: a refused comment is noted, never tried again (it could post twice).
        if (row.firstComment && plug.comment) {
          try {
            await plug.comment(published.externalId, row.firstComment)
          } catch (err) {
            result.commentError = err instanceof PublishError ? err.message : 'Couldn’t add the first comment'
          }
        }
      } catch (err) {
        const again = err instanceof PublishError && err.again
        const tries = (results[at]?.tries ?? 0) + (again ? 1 : 0)
        result = {
          accountId,
          channel,
          error: err instanceof PublishError ? err.message : 'Couldn’t post',
          ...(again ? { tries } : {}),
        }
      }
    }
    if (at >= 0) results[at] = result
    else results.push(result)
  }
  const failed = results.filter((r) => r.error && !r.externalId)
  // Every failure posted nothing and may pass later (Instagram busy, slow down): it goes again in a while.
  const later = failed.length > 0 && failed.every((r) => r.tries && r.tries < PUBLISH_TRIES)
  if (later) {
    await db
      .update(posts)
      .set({ status: 'scheduled', scheduledAt: new Date(Date.now() + RETRY_AFTER_MS), results, updatedAt: new Date() })
      .where(eq(posts.id, row.id))
    return { posted: results.length - failed.length, failed: 0 }
  }
  await db
    .update(posts)
    .set({ status: failed.length ? 'failed' : 'posted', results, updatedAt: new Date() })
    .where(eq(posts.id, row.id))
  await postEvent(db, failed.length ? 'post.failed' : 'post.published', row, failed[0]?.error ?? '')
  if (failed.length) {
    await notifyTeam(db, {
      kind: 'post',
      actorType: 'system',
      body: `A post couldn’t go out\n${failed[0]?.error}`,
    })
  }
  return { posted: results.length - failed.length, failed: failed.length }
}

/** How many times a post that posted nothing goes again on its own, and how long it waits between. */
const PUBLISH_TRIES = 3
const RETRY_AFTER_MS = 10 * 60_000

/** Claims this shop's due posts (so two workers can't send one twice) and sends them. */
export async function publishDuePosts(db: Db, now = new Date()) {
  const claimed = await db
    .update(posts)
    .set({ status: 'publishing', updatedAt: now })
    .where(and(eq(posts.status, 'scheduled'), lte(posts.scheduledAt, now)))
    .returning()
  const result = { posts: claimed.length, failed: 0 }
  for (const row of claimed) result.failed += (await publishPost(db, row)).failed
  return result
}

/**
 * Posts left in 'publishing' by a worker that stopped mid-send. They aren't sent again on their own (some accounts
 * may have them already): they show as failed, with what was sent kept, for the owner to try again.
 */
async function releaseStuck(db: Db) {
  await db
    .update(posts)
    .set({ status: 'failed', updatedAt: new Date() })
    .where(and(eq(posts.status, 'publishing'), lt(posts.updatedAt, new Date(Date.now() - 15 * 60_000))))
}

const STATS_EVERY_MS = 6 * 60 * 60 * 1000

/** Likes, comments, saves and shares for this shop's posts from the last 30 days, a few hours apart. */
export async function refreshPostStats(db: Db, now = new Date()) {
  const due = await db
    .select()
    .from(posts)
    .where(
      and(
        eq(posts.status, 'posted'),
        gte(posts.updatedAt, new Date(now.getTime() - 30 * 86_400_000)),
        or(isNull(posts.statsAt), lt(posts.statsAt, new Date(now.getTime() - STATS_EVERY_MS))),
      ),
    )
    .limit(100)
  for (const row of due) {
    const results = await Promise.all(
      row.results.map(async (r) => {
        if (!r.externalId) return r
        const plug = await plugFor(db, r.accountId)
        const stats = await plug?.stats?.(r.externalId).catch(() => undefined)
        return stats ? { ...r, stats } : r
      }),
    )
    await db.update(posts).set({ results, statsAt: now }).where(eq(posts.id, row.id))
    const today = await shopDay(db, now)
    for (const r of results) {
      if (!r.stats) continue
      const numbers = {
        likes: r.stats.likes,
        comments: r.stats.comments,
        shares: r.stats.shares ?? null,
        saves: r.stats.saves ?? null,
        views: r.stats.views ?? null,
        reach: r.stats.reach ?? null,
        updatedAt: now,
      }
      await db
        .insert(postDays)
        .values({ postId: row.id, accountId: r.accountId, channel: r.channel, day: today, ...numbers })
        .onConflictDoUpdate({ target: [postDays.postId, postDays.accountId, postDays.day], set: numbers })
    }
  }
  return due.length
}

/** Today's date in the shop's timezone, as Postgres dates are written. */
async function shopDay(db: Db, now: Date) {
  const { timezone } = await getWorkspace(db)
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now)
}

/** Each account's followers, once a day: the first stats run of the day saves them. */
export async function saveFollowers(db: Db, now = new Date()) {
  const today = await shopDay(db, now)
  const have = await db
    .select({ accountId: postAccountDays.accountId })
    .from(postAccountDays)
    .where(eq(postAccountDays.day, today))
  const done = new Set(have.map((h) => h.accountId))
  let saved = 0
  for (const account of await postAccounts(db)) {
    if (account.problem || done.has(account.accountId)) continue
    const plug = await plugFor(db, account.accountId)
    const followers = await plug?.followers().catch(() => undefined)
    if (followers === undefined) continue
    await db
      .insert(postAccountDays)
      .values({ accountId: account.accountId, channel: account.channel, day: today, followers })
      .onConflictDoNothing()
    saved++
  }
  return saved
}

/**
 * Posts due within the hour that an account can't take (disconnected, or the bot can't post): the team hears once,
 * while there's still time to fix it.
 */
export async function warnDisconnected(db: Db, now = new Date()) {
  const soon = await db
    .select()
    .from(posts)
    .where(
      and(
        eq(posts.status, 'scheduled'),
        isNull(posts.connectionWarnedAt),
        lte(posts.scheduledAt, new Date(now.getTime() + 60 * 60_000)),
        gte(posts.scheduledAt, now),
      ),
    )
  if (!soon.length) return 0
  const accounts = await postAccounts(db)
  let warned = 0
  for (const row of soon) {
    const trouble = row.accountIds.flatMap((id) => {
      const account = accounts.find((a) => a.accountId === id)
      if (!account) return ['An account it goes to is no longer connected']
      return account.problem ? [`${account.name}: ${account.problem}`] : []
    })
    if (!trouble.length) continue
    await db.update(posts).set({ connectionWarnedAt: now }).where(eq(posts.id, row.id))
    const words = row.caption.split('\n')[0]?.slice(0, 60) || 'A post with photos'
    await notifyTeam(db, {
      kind: 'post',
      actorType: 'system',
      body: `A post due within the hour can’t go out yet: ${words}\n${trouble[0]}`,
    })
    warned++
  }
  return warned
}

/** Every shop with posts due or to read results for, each in its own shop; run by the worker. */
export async function runAllPosts(db: Db, what: 'publish' | 'stats') {
  const shops = await db.execute<{ shop_id: string }>(
    what === 'publish'
      ? sql`select distinct shop_id from posts where status in ('scheduled', 'publishing') and scheduled_at <= now() + interval '1 hour'`
      : sql`select shop_id from posts union select shop_id from post_accounts where network = 'threads'`,
  )
  for (const { shop_id } of shops.rows) {
    await inShop(shop_id, async () => {
      if (what === 'stats') {
        await refreshThreadsTokens(db)
        await saveFollowers(db)
        return void (await refreshPostStats(db))
      }
      await releaseStuck(db)
      await warnDisconnected(db)
      await publishDuePosts(db)
    }).catch((err) => log.warn(`[posts] ${what} failed:`, err instanceof Error ? err.message : err))
  }
}
