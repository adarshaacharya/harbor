import {
  addShopEvent,
  and,
  type Db,
  desc,
  drawGiveaway,
  GiveawayError,
  getDb,
  getWorkspace,
  inArray,
  installedTemplates,
  markTemplatesInstalled,
  playbooks,
  posts,
  products,
  searchProducts,
  skillInForce,
} from '@harbor/db'
import { checkPost, draftAiPost, postAccounts } from '@harbor/posts/service'
import { captionFor, POST_CHANNELS, POST_RULES, type PostChannel } from '@harbor/shared'
import { defineAbilityFor } from '@harbor/shared/ability'
import { saveUpload, sniffImage } from '@harbor/storage'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { type ChangeCheck, changeTool } from './change-tool.ts'
import { ownerFilePath, readSandboxFile } from './sandbox.ts'

/**
 * The AI's posting tools for the shop's Facebook Page, Instagram and Telegram channels. It plans and writes posts by the shop's own
 * skills (Brand voice, Posting), which the owner edits; code checks every post (each app's rules, the catalogue's
 * prices, accounts that can post) and nothing goes out without the owner's yes: on a card in Ask, or in Posts for
 * the ones a routine wrote.
 */

type Ctx = { requestContext?: { get(key: string): unknown } }
const userOf = (c: Ctx) => ({
  id: String(c.requestContext?.get('userId') ?? ''),
  role: String(c.requestContext?.get('role') ?? 'agent'),
})
const mayPost = (c: Ctx) => {
  const u = userOf(c)
  return defineAbilityFor({ id: u.id, role: u.role }).can('update', 'Workspace')
}

/** The posting skills every shop starts with, for the operations agent; added once, then the owner's to change. */
const POSTING_SKILLS = [
  {
    name: 'Brand voice',
    trigger: 'Writing a post, caption or announcement for the shop’s Facebook, Instagram or Telegram channel',
    instructions: [
      '1. Sound like the shop talking to a regular customer: warm, short, plain words, in the language its customers use.',
      '2. Start with what’s new or useful (a new arrival, back in stock, an offer), not with hype.',
      '3. Mention a price only as the catalogue has it.',
      '4. End with how to buy, e.g. “Message us to order”.',
      '5. Two emojis at most. No ALL CAPS.',
    ].join('\n'),
  },
  {
    name: 'Posting',
    trigger: 'Planning, writing or scheduling posts for Facebook, Instagram or Telegram',
    instructions: [
      '1. Look at recent posts first: don’t post the same product twice in two weeks, and learn from what got the most likes and comments.',
      '2. Prefer new arrivals, items back in stock and best sellers that are in stock.',
      '3. Use the product’s own photos, the best one first.',
      '4. Instagram: up to about 120 words, with 3 to 5 fitting hashtags at the end. Facebook: shorter, 2 hashtags at most. Telegram: like Facebook, no hashtags.',
      '5. One post a day at most, around 11am–1pm or 6–9pm shop time, unless results show better times.',
    ].join('\n'),
  },
]

export async function ensurePostingSkills(db: Db) {
  const key = 'skills:posting'
  if ((await installedTemplates(db)).includes(key)) return
  await db
    .insert(playbooks)
    .values(POSTING_SKILLS.map((s) => ({ ...s, agents: ['assistant'], source: 'user' as const })))
  await markTemplatesInstalled(db, [key])
}

/** The shop's posting skills' words, for writing a caption outside an agent run (the composer's Write with AI). */
export async function postingSkillText(db: Db) {
  await ensurePostingSkills(db)
  const rows = await db
    .select({ name: playbooks.name, instructions: playbooks.instructions })
    .from(playbooks)
    .where(
      and(
        skillInForce,
        inArray(
          playbooks.name,
          POSTING_SKILLS.map((s) => s.name),
        ),
      ),
    )
  return rows.map((r) => `${r.name}:\n${r.instructions}`).join('\n\n')
}

const when = (iso: string | null | undefined, timeZone: string) =>
  iso
    ? new Intl.DateTimeFormat('en', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone,
      }).format(new Date(iso))
    : 'as soon as it’s approved'

const recentPosts = createTool({
  id: 'recent-posts',
  description:
    'The shop’s posts: waiting for approval, scheduled, and posted in the last 60 days with their likes, comments, ' +
    'saves and shares, and which accounts can post. Read before planning or writing posts.',
  inputSchema: z.object({}),
  execute: async () => {
    const db = getDb()
    await ensurePostingSkills(db)
    const [{ timezone }, accounts, rows] = await Promise.all([
      getWorkspace(db),
      postAccounts(db),
      db.select().from(posts).orderBy(desc(posts.createdAt)).limit(40),
    ])
    const productIds = [...new Set(rows.flatMap((r) => r.productIds))]
    const named = productIds.length
      ? await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds))
      : []
    return {
      accounts: accounts.map((a) => ({
        account: a.channel,
        name: a.name,
        ...(a.problem ? { cantPost: a.problem } : {}),
      })),
      posts: rows.map((r) => ({
        ...(r.status === 'posted' ? { postId: r.id } : {}),
        status: r.status,
        when: when(r.scheduledAt?.toISOString(), timezone),
        products: r.productIds.flatMap((id) => named.filter((p) => p.id === id).map((p) => p.name)),
        words: r.caption.slice(0, 300),
        by: r.source === 'ai' ? 'AI' : 'owner',
        results: r.results.map((x) => ({
          account: x.channel,
          ...(x.error ? { error: x.error } : {}),
          ...(x.stats ?? {}),
        })),
      })),
    }
  },
})

const savePostPhotos = createTool({
  id: 'save-post-photos',
  description:
    'Photos the owner attached here (paths from the notes in their messages) saved for a post: returns their /uploads paths to pass to ' +
    'schedule-post. Product photos already have paths (recent-posts and product lookups show them).',
  inputSchema: z.object({
    photos: z
      .array(z.string().regex(ownerFilePath('jpe?g|png|webp'), 'The path of a photo the owner sent'))
      .min(1)
      .max(10),
  }),
  execute: async ({ photos }, context) => {
    if (!context.requestContext) return { ok: false, error: 'No sandbox for this chat' }
    const saved: string[] = []
    for (const path of photos) {
      const bytes = new Uint8Array(await readSandboxFile(context.requestContext as never, path))
      const type = sniffImage(bytes)
      if (!type) return { ok: false, error: `${path} isn’t a photo` }
      saved.push(await saveUpload(bytes, type))
    }
    return { ok: true, photos: saved }
  },
})

const postInput = z.object({
  words: z.string().trim().min(1).max(2200).describe('The caption, in the shop’s Brand voice'),
  instagramWords: z.string().trim().max(2200).optional().describe('Different words for Instagram, if they differ'),
  facebookWords: z.string().trim().max(5000).optional().describe('Different words for Facebook, if they differ'),
  telegramWords: z.string().trim().max(4096).optional().describe('Different words for Telegram, if they differ'),
  firstComment: z
    .string()
    .trim()
    .max(2200)
    .optional()
    .describe('Posted as the shop’s own first comment on Facebook and Instagram, e.g. hashtags or the shop link'),
  products: z
    .array(z.string())
    .max(10)
    .describe('Names of the products it shows; their photos are used when none are given'),
  photos: z
    .array(z.string().regex(/^\/uploads\/[\w-]+\.(jpe?g|png|webp)$/i))
    .max(10)
    .optional()
    .describe('/uploads paths, best first; leave out to use the products’ photos'),
  accounts: z.array(z.enum(POST_CHANNELS)).optional().describe('Where to post; leave out for every account that can'),
  at: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('When to post, as an ISO time with the shop’s offset; leave out to post once approved'),
  why: z
    .string()
    .max(300)
    .describe('One line for the owner: why this post now, e.g. "Back in stock; 6 asked this week"'),
})
type PostInput = z.infer<typeof postInput>

/** A post as the AI asked for it, made concrete: products found, photos picked, accounts chosen, checks run. */
async function planned(input: PostInput) {
  const db = getDb()
  const found: { id: string; name: string; images: string[] }[] = []
  const missing: string[] = []
  for (const name of input.products) {
    const [match] = await searchProducts(db, name, 1)
    if (!match) missing.push(name)
    else if (!found.some((f) => f.id === match.id)) {
      const [row] = await db
        .select({ images: products.images })
        .from(products)
        .where(inArray(products.id, [match.id]))
      found.push({ id: match.id, name: match.name, images: row?.images ?? [] })
    }
  }
  if (missing.length) return { error: `No product matches ${missing.map((m) => `“${m}”`).join(', ')}` }
  const images = (input.photos?.length ? input.photos : found.flatMap((p) => p.images.slice(0, 3))).slice(0, 10)
  const accounts = await postAccounts(db)
  const wanted = accounts.filter((a) => (input.accounts?.length ? input.accounts.includes(a.channel) : !a.problem))
  if (!wanted.length) {
    return {
      error: accounts.length
        ? 'No account can post right now; see recent-posts for why'
        : 'Connect a Facebook Page or Instagram in Settings → Channels, or make the shop’s Telegram bot an admin of a channel, first',
    }
  }
  const captions: Partial<Record<PostChannel, string>> = {
    ...(input.instagramWords ? { instagram: input.instagramWords } : {}),
    ...(input.facebookWords ? { facebook: input.facebookWords } : {}),
    ...(input.telegramWords ? { telegram: input.telegramWords } : {}),
  }
  const values = {
    caption: input.words,
    captions,
    firstComment: input.firstComment ?? '',
    images,
    accountIds: wanted.map((a) => a.accountId),
    productIds: found.map((p) => p.id),
  }
  const problems = await checkPost(db, values)
  if (problems.length) return { error: problems.join('. ') }
  const { timezone } = await getWorkspace(db)
  return { values, wanted, found, timezone }
}

/** The owner's card: where and when, the photos, and each app's words. */
const cardOf = (p: Extract<Awaited<ReturnType<typeof planned>>, { values: unknown }>, input: PostInput) => {
  const channels = [...new Set(p.wanted.map((a) => a.channel))]
  const words = channels.map((c) => ({ c, text: captionFor(p.values, c) }))
  const same = new Set(words.map((w) => w.text)).size === 1
  return {
    title: `Post on ${p.wanted.map((a) => a.name).join(' and ')}, ${when(input.at, p.timezone)}`,
    link: '/posts',
    images: p.values.images,
    rows: same
      ? [{ name: 'Words', to: words[0]?.text ?? '' }]
      : words.map((w) => ({ name: POST_RULES[w.c].label, to: w.text })),
    notes: [input.why, ...(p.found.length ? [`Shows ${p.found.map((f) => f.name).join(', ')}`] : [])],
  }
}

const schedulePost = changeTool({
  id: 'schedule-post',
  page: '/posts',
  permission: ['update', 'Workspace'],
  refused: 'You do not have permission to post for the shop',
  description:
    'Post on the shop’s Facebook Page, Instagram and Telegram channels, now or at a time: write it by the Brand voice and Posting ' +
    'skills, from real products. Each app’s rules and the catalogue’s prices are checked first.',
  inputSchema: postInput,
  check: async (input): Promise<ChangeCheck> => {
    const p = await planned(input)
    return p.error !== undefined ? { error: p.error } : { card: cardOf(p, input) }
  },
  execute: async (input, context) => {
    const p = await planned(input)
    if (p.error !== undefined) return { ok: false, error: p.error }
    const at = input.at && new Date(input.at).getTime() > Date.now() ? new Date(input.at) : new Date()
    const userId = userOf(context).id || null
    const [row] = await getDb()
      .insert(posts)
      .values({
        ...p.values,
        status: 'scheduled',
        source: 'ai',
        note: input.why,
        scheduledAt: at,
        createdByUserId: userId,
        approvedByUserId: userId,
        approvedAt: new Date(),
      })
      .returning({ id: posts.id })
    if (row) {
      const words = p.values.caption.split('\n')[0]?.slice(0, 80) || 'A post with photos'
      await addShopEvent(getDb(), { type: 'post.scheduled', subjectId: row.id, summary: words })
    }
    return { ok: true, done: `Scheduled for ${when(at.toISOString(), p.timezone)}.`, link: '/posts' }
  },
})

/**
 * For routines, which run with nobody to ask: the post is saved for the owner to approve in Posts. It never goes
 * out on its own, and its time passing without an answer means no.
 */
const draftPost = createTool({
  id: 'draft-post',
  description:
    'Write a post for the owner to approve later in Posts (it never goes out without them). Write it by the Brand ' +
    'voice and Posting skills; suggest a time with at.',
  inputSchema: postInput,
  execute: async (input, context) => {
    const p = await planned(input)
    if (p.error !== undefined) return { ok: false, error: p.error }
    const routineId = context.requestContext?.get('routineId')
    const saved = await draftAiPost(getDb(), {
      ...p.values,
      scheduledAt: input.at ?? null,
      note: input.why,
      ...(typeof routineId === 'string' ? { routineId } : {}),
    })
    if (!saved.post) return { ok: false, error: (saved.problems ?? []).join('. ') }
    const actions = context.requestContext?.get('actions') as { kind: string; detail: string }[] | undefined
    actions?.push({ kind: 'drafted', detail: `Post: ${input.words.slice(0, 60)}` })
    return { ok: true, done: 'Waiting for the owner’s approval in Posts.' }
  },
})

/**
 * An idea for a post, kept for later with no time and nowhere to go yet: from what customers keep asking, or what
 * did well. It shows in Posts' No date column, where the owner (or the AI, when asked) turns it into a post.
 */
const savePostIdea = createTool({
  id: 'save-post-idea',
  description:
    'Keep an idea for a future post in Posts, with no time yet: something customers keep asking about, a product to ' +
    'show, or what did well before. It posts nothing. Say in why where the idea came from.',
  inputSchema: z.object({
    idea: z.string().trim().min(3).max(300).describe('The idea in one or two lines, as a first draft of the words'),
    why: z.string().trim().min(3).max(200).describe('Where it came from, e.g. "Asked 3 times in chats this week"'),
    products: z.array(z.string()).max(5).optional().describe('Names of products it would show'),
  }),
  execute: async (input) => {
    const db = getDb()
    const found = (await Promise.all((input.products ?? []).map((name) => searchProducts(db, name, 1)))).flat()
    const [row] = await db
      .insert(posts)
      .values({
        status: 'draft',
        source: 'ai',
        caption: input.idea,
        note: input.why,
        productIds: found.map((p) => p.id),
      })
      .returning({ id: posts.id })
    return row ? { ok: true, done: 'Saved in Posts under No date.', link: `/posts?post=${row.id}` } : { ok: false }
  },
})

/** In Ask: the owner approves each post on its card. */
/**
 * A giveaway winner from a posted post's comments, picked at random in code: the AI only passes the post and the
 * words entries must contain, so it can't choose who wins. Every draw is kept and shows on the post.
 */
const pickGiveawayWinner = createTool({
  id: 'pick-giveaway-winner',
  description:
    'Pick a giveaway winner at random from the people who commented on a posted Facebook or Instagram post (postId ' +
    'from recent-posts), once each, leaving out hidden comments and the shop. mustInclude keeps only comments with ' +
    'those words ("done"). The app picks; report the winner and how many entered as given. Every draw is listed on ' +
    'the post, so only draw again if the owner asks.',
  inputSchema: z.object({ postId: z.uuid(), mustInclude: z.string().max(60).optional() }),
  execute: async ({ postId, mustInclude }, context) => {
    if (!mayPost(context)) return { ok: false, error: 'Only admins can run a giveaway' }
    try {
      const draw = await drawGiveaway(getDb(), postId, {
        mustInclude,
        userId: userOf(context).id || null,
      })
      return { ok: true, entered: draw.entries, winner: draw.winner, link: '/posts?tab=posts' }
    } catch (err) {
      if (err instanceof GiveawayError) return { ok: false, error: err.message }
      throw err
    }
  },
})

export const postTools = { recentPosts, savePostPhotos, schedulePost, savePostIdea, pickGiveawayWinner }
/** In routines: posts wait in Posts for approval. */
export const routinePostTools = { recentPosts, draftPost, savePostIdea }
