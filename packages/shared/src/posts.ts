/**
 * Posts the shop puts on its Facebook Page, Instagram and Telegram channels from the app: the words people see in
 * each app's rules, so the composer, the server and the AI check a post the same way before anything goes out.
 * Limits follow each app's docs (Instagram media reference: 2,200 characters, 30 hashtags, 20 @ tags, JPEG photos,
 * 4:5 to 1.91:1; Telegram Bot API: 4,096 characters in a message, 1,024 in a photo's caption; Threads: 500
 * characters, 20 in a carousel; X: 280 characters, 4 photos; Pinterest: a 100-character title and 800-character
 * description, 2 to 5 photos in a carousel, photos only here).
 */
export const POST_CHANNELS = ['facebook', 'instagram', 'telegram', 'threads', 'x', 'pinterest'] as const
export type PostChannel = (typeof POST_CHANNELS)[number]

/**
 * draft: being written. approval: the AI wrote it and it waits for the owner (it never goes out on its own).
 * scheduled: approved, goes out at its time. publishing, posted, failed: what happened when it went out.
 */
export const POST_STATUSES = ['draft', 'approval', 'scheduled', 'publishing', 'posted', 'failed'] as const
export type PostStatus = (typeof POST_STATUSES)[number]

export type PostStats = {
  likes: number
  comments: number
  reach?: number
  views?: number
  shares?: number
  saves?: number
}

/** How a post went on one account. */
export type PostResult = {
  accountId: string
  channel: PostChannel
  externalId?: string
  url?: string
  error?: string
  postedAt?: string
  stats?: PostStats
  /** Tries that failed before anything was posted; it goes again on its own a few times. */
  tries?: number
  /** The post went out but its first comment didn't, in the app's words; never tried again. */
  commentError?: string
}

/**
 * An account posts can go to: the Facebook Page or Instagram account of a connected channel, a Telegram channel, or
 * a Threads, X or Pinterest account the owner added keys for.
 */
export type PostAccount = {
  accountId: string
  channel: PostChannel
  name: string
  /** Why it can't post now, in the owner's words; absent when it can. */
  problem?: string
  /** Added here with pasted keys (Threads, X, Pinterest), so it's removed here too. */
  ownKeys?: true
}

/** What a post photo shows, as the AI read it (facts the words may use), and its alt text for Instagram and Facebook. */
export type PostPhotoNote = { seen: string; alt: string }

export type Post = {
  id: string
  status: PostStatus
  caption: string
  /** Words for one app in place of the shared caption. */
  captions: Partial<Record<PostChannel, string>>
  /** Posted as the shop's own first comment under it on Facebook and Instagram (Postiz's first comment). */
  firstComment: string
  images: string[]
  /** One short MP4 instead of photos: a Facebook video, an Instagram Reel, a Telegram video (Postiz's video posts). */
  video: string | null
  /** Keyed by photo path; a photo without one wasn't read yet. */
  photoNotes: Record<string, PostPhotoNote>
  accountIds: string[]
  products: { id: string; name: string }[]
  scheduledAt: string | null
  source: 'user' | 'ai'
  /** The AI's reason for this post, for the owner ("Back in stock, and asked about 6 times this week"). */
  note: string
  approvedBy: string | null
  results: PostResult[]
  createdAt: string
  updatedAt: string
}

type Rule = {
  label: string
  maxCaption?: number
  /** A shorter limit when the post has photos (Telegram's caption). */
  maxPhotoCaption?: number
  maxHashtags?: number
  maxMentions?: number
  needsPhoto: boolean
  jpegOnly: boolean
  /** Photos one post takes, when fewer than MAX_POST_PHOTOS. */
  maxPhotos?: number
  /** Takes photos only here. */
  noVideo?: boolean
}

export const POST_RULES: Record<PostChannel, Rule> = {
  facebook: { label: 'Facebook', needsPhoto: false, jpegOnly: false },
  instagram: {
    label: 'Instagram',
    maxCaption: 2200,
    maxHashtags: 30,
    maxMentions: 20,
    needsPhoto: true,
    jpegOnly: true,
  },
  telegram: { label: 'Telegram', maxCaption: 4096, maxPhotoCaption: 1024, needsPhoto: false, jpegOnly: false },
  threads: { label: 'Threads', maxCaption: 500, needsPhoto: false, jpegOnly: false },
  x: { label: 'X', maxCaption: 280, maxPhotos: 4, needsPhoto: false, jpegOnly: false },
  pinterest: { label: 'Pinterest', maxCaption: 900, maxPhotos: 5, needsPhoto: true, noVideo: true, jpegOnly: false },
}

/** A post's video: an MP4 the shop uploaded (16 MB at most, so short clips and Reels). */
export const POST_VIDEO_PATH = /^\/uploads\/[a-zA-Z0-9_-]+\.mp4$/

/** Photos in one post; Instagram allows more in a carousel, but more than this rarely helps a shop. */
export const MAX_POST_PHOTOS = 10
/** Instagram's accepted shapes, width over height: 4:5 to 1.91:1. */
export const INSTAGRAM_RATIO = [0.8, 1.91] as const

export const captionFor = (post: Pick<Post, 'caption' | 'captions'>, channel: PostChannel) =>
  post.captions[channel]?.trim() || post.caption.trim()

/** The most characters one app takes for these words: Telegram allows fewer under a photo. */
export function captionLimit(channel: PostChannel, hasPhotos: boolean): number | undefined {
  const rule = POST_RULES[channel]
  return (hasPhotos && rule.maxPhotoCaption) || rule.maxCaption
}

/** Keeps the first `max` hashtags and drops the rest, tidying the spaces they leave. */
export function capHashtags(text: string, max: number) {
  let seen = 0
  return text
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, (tag) => (++seen > max ? '' : tag))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** Cuts at the last space that fits, ending with "…", for words that are still too long. */
export function cutAtWord(text: string, limit: number) {
  if (text.length <= limit) return text
  const room = text.slice(0, limit - 1)
  const space = room.search(/\s\S*$/)
  return `${(space > limit * 0.6 ? room.slice(0, space) : room).trimEnd()}…`
}

export const hashtagCount = (text: string) => text.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0
export const mentionCount = (text: string) => text.match(/(^|\s)@[\w.]+/g)?.length ?? 0

/** What stops a post from going out, in the owner's words; empty when it's fine. */
export function postProblems(
  post: Pick<Post, 'caption' | 'captions' | 'images'> & { video?: string | null },
  channels: PostChannel[],
): string[] {
  const problems: string[] = []
  const media = post.images.length > 0 || Boolean(post.video)
  if (!channels.length) problems.push('Pick where to post')
  if (post.images.length > MAX_POST_PHOTOS) problems.push(`${MAX_POST_PHOTOS} photos at most`)
  if (post.video && post.images.length) problems.push('Post photos or a video, not both')
  for (const channel of new Set(channels)) {
    const rule = POST_RULES[channel]
    const text = captionFor(post, channel)
    if (rule.needsPhoto && !media) problems.push(`${rule.label} needs a photo${rule.noVideo ? '' : ' or a video'}`)
    if (rule.noVideo && post.video) problems.push(`${rule.label} takes photos, not a video`)
    if (rule.maxPhotos && post.images.length > rule.maxPhotos)
      problems.push(`${rule.label}: ${rule.maxPhotos} photos at most`)
    if (!text && !media) problems.push(`${rule.label}: add words, a photo or a video`)
    if (rule.jpegOnly && post.images.some((p) => !/\.jpe?g$/i.test(p)))
      problems.push(`${rule.label} takes JPEG photos only`)
    const max = (media && rule.maxPhotoCaption) || rule.maxCaption
    if (max && text.length > max)
      problems.push(`${rule.label}: ${text.length.toLocaleString()} characters, ${max.toLocaleString()} at most`)
    if (rule.maxHashtags && hashtagCount(text) > rule.maxHashtags)
      problems.push(`${rule.label}: ${rule.maxHashtags} hashtags at most`)
    if (rule.maxMentions && mentionCount(text) > rule.maxMentions)
      problems.push(`${rule.label}: ${rule.maxMentions} @ tags at most`)
  }
  return problems
}

/** Ways to change a caption's words from the composer: none of them adds facts, prices or another language. */
export const POST_REWRITE_MODES = ['shorter', 'longer', 'casual', 'formal', 'again', 'fit'] as const
export type PostRewriteMode = (typeof POST_REWRITE_MODES)[number]

const CURRENCY = String.raw`(?:rs\.?|npr|inr|pkr|bdt|lkr|usd|aud|cad|sgd|nzd|eur|gbp|aed|myr|php|idr|ngn|kes|zar|रु\.?|₹|\$|€|£|৳)`
const AMOUNT = String.raw`(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)`
const PRICE = new RegExp(String.raw`${CURRENCY}\s?${AMOUNT}|${AMOUNT}\s?${CURRENCY}(?![\p{L}])`, 'giu')

/** Money amounts written in a caption ("Rs 1,800", "$24.99", "2,200 NPR"). */
export function captionPrices(text: string): number[] {
  return [...text.matchAll(PRICE)].map((m) => Number((m[1] ?? m[2] ?? '').replace(/,/g, '')))
}

/**
 * Prices in a caption that aren't a price of the products it shows (their sizes' prices and compare-at prices), so
 * a post never states a price the catalogue doesn't have. A caption with prices but no products can't be checked.
 */
export function wrongCaptionPrices(text: string, allowed: number[]): number[] {
  return captionPrices(text).filter((amount) => !allowed.some((p) => Math.abs(p - amount) < 0.01))
}

export const INSIGHTS_RANGES = ['7d', '30d', 'month'] as const
export type InsightsRange = (typeof INSIGHTS_RANGES)[number]

/** A number for the period and the one before it, of the same length. */
export type Compared = { now: number; before: number }

/** The Posts page's Insights, in the shop's own days (YYYY-MM-DD). */
export type PostInsights = {
  range: InsightsRange
  from: string
  to: string
  previous: { from: string; to: string }
  currency: string
  totals: {
    posts: Compared
    followers: Compared
    likes: Compared
    comments: Compared
    views: Compared
    /** Orders with a posted product, placed within saleWindowDays of the post. */
    orders: Compared
    sales: Compared
  }
  likesPerDay: { day: string; likes: number; before: number }[]
  followersPerDay: { day: string; followers: number }[]
  topPosts: {
    id: string
    words: string
    image: string | null
    channels: PostChannel[]
    postedAt: string
    likes: number
    comments: number
    orders: number
    sales: number
  }[]
  accounts: {
    accountId: string
    channel: PostChannel
    name: string
    problem?: string
    posts: number
    followers: number | null
    followersGained: number | null
    likes: number
    comments: number
    engagement: number | null
  }[]
  /** Likes and comments per post, by weekday (Monday first) and hour block; null where nothing was posted. */
  bestTimes: (number | null)[][]
  hourBlocks: number[]
  saleWindowDays: number
  days: number
}
