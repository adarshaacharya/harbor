import { type PostFinding, postFindings, rewritePostWords, writePostWords } from '@harbor/ai'
import { currentShopId, type Db, drawGiveaway, GiveawayError, listGiveawayDraws } from '@harbor/db'
import { log } from '@harbor/log'
import { postInsights } from '@harbor/posts/insights'
import {
  approvePost,
  checkPostAccount,
  connectPostAccount,
  deletePost,
  getPost,
  listPosts,
  movePost,
  PostProblem,
  postAccounts,
  removePostAccount,
  retryPost,
  savePost,
} from '@harbor/posts/service'
import {
  INSIGHTS_RANGES,
  POST_CHANNELS,
  POST_REWRITE_MODES,
  postAccountBody,
  postBody,
  postPhotoNotes,
  UPLOAD_PATH,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

/** A problem the owner can fix comes back in their words; anything else is a real error. */
const handled = async <T>(c: Context, run: () => Promise<T>): Promise<Response> => {
  try {
    return c.json(await run())
  } catch (err) {
    if (err instanceof PostProblem) return c.json({ error: err.message }, 409)
    throw err
  }
}

/** What worked, by shop, period and day: the AI reads each period's numbers once a day. */
const findings = new Map<string, PostFinding[]>()

/** Posts for the shop's Facebook Page and Instagram: the owner's own, and the AI's waiting for approval. */
export function postRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/', can('read', 'Workspace'), async (c) => {
    const [posts, accounts] = await Promise.all([listPosts(db), postAccounts(db)])
    return c.json({ posts, accounts })
  })

  // Write with AI in the composer: words from the products and the owner's line, by the shop's posting skills.
  app.post(
    '/write',
    can('update', 'Workspace'),
    zValidator(
      'json',
      z.object({
        productIds: z.array(z.string().uuid()).max(10),
        channels: z.array(z.enum(POST_CHANNELS)).min(1),
        idea: z.string().trim().max(500).optional(),
        images: z.array(z.string().regex(UPLOAD_PATH)).max(10).default([]),
        photoNotes: postPhotoNotes,
      }),
    ),
    async (c) => {
      const input = c.req.valid('json')
      if (!input.productIds.length && !input.idea && !input.images.length)
        return c.json({ error: 'Add a photo, pick products or write a line about it' }, 400)
      const out = await writePostWords(db, input)
      return 'error' in out ? c.json(out, 422) : c.json(out)
    },
  )

  // Insights for the period asked for, against the one before it.
  app.get(
    '/insights',
    can('read', 'Workspace'),
    zValidator('query', z.object({ range: z.enum(INSIGHTS_RANGES).default('7d') })),
    async (c) => c.json(await postInsights(db, c.req.valid('query').range)),
  )

  // What worked in the period: up to three findings, each with a request the owner can send to the AI.
  app.get(
    '/insights/findings',
    can('read', 'Workspace'),
    zValidator('query', z.object({ range: z.enum(INSIGHTS_RANGES).default('7d') })),
    async (c) => {
      const { range } = c.req.valid('query')
      const key = `${currentShopId()}:${range}:${new Date().toISOString().slice(0, 10)}`
      let found = findings.get(key)
      if (!found) {
        found = await postFindings(db, await postInsights(db, range)).catch((err) => {
          log.warn('[posts] findings failed:', err instanceof Error ? err.message : err)
          return []
        })
        const today = key.slice(-10)
        for (const old of findings.keys()) if (!old.endsWith(today)) findings.delete(old)
        findings.set(key, found)
      }
      return c.json({ findings: found })
    },
  )

  // The composer's rewrite options for one app's words: shorter, longer, casual, formal, another version, or to fit.
  app.post(
    '/rewrite',
    can('update', 'Workspace'),
    zValidator(
      'json',
      z.object({
        text: z.string().trim().min(1, 'Write something first').max(8000),
        channel: z.enum(POST_CHANNELS),
        mode: z.enum(POST_REWRITE_MODES),
        hasPhotos: z.boolean(),
      }),
    ),
    async (c) => {
      const out = await rewritePostWords(db, c.req.valid('json'))
      return 'error' in out ? c.json(out, 422) : c.json(out)
    },
  )

  app.get('/:id', can('read', 'Workspace'), async (c) => {
    const post = await getPost(db, c.req.param('id'))
    return post ? c.json(post) : c.json({ error: 'Post not found' }, 404)
  })

  // Threads, X and Pinterest accounts from keys the owner pastes: checked with the app (giving Pinterest's boards to
  // pick from), then saved encrypted. The keys never come back to the browser.
  app.post('/accounts/check', can('update', 'Workspace'), zValidator('json', postAccountBody), (c) =>
    handled(c, async () => {
      const found = await checkPostAccount(c.req.valid('json'))
      return { name: found.name, boards: found.boards ?? [] }
    }),
  )
  app.post('/accounts', can('update', 'Workspace'), zValidator('json', postAccountBody), (c) =>
    handled(c, () => connectPostAccount(db, c.req.valid('json'))),
  )
  app.delete('/accounts/:id', can('update', 'Workspace'), (c) =>
    handled(c, async () => {
      await removePostAccount(db, c.req.param('id'))
      return { ok: true }
    }),
  )

  app.post('/', can('update', 'Workspace'), zValidator('json', postBody), (c) =>
    handled(c, () => savePost(db, c.req.valid('json'), c.get('user').id)),
  )

  app.put('/:id', can('update', 'Workspace'), zValidator('json', postBody), (c) =>
    handled(c, () => savePost(db, c.req.valid('json'), c.get('user').id, c.req.param('id'))),
  )

  app.post(
    '/:id/approve',
    can('update', 'Workspace'),
    zValidator('json', z.object({ scheduledAt: z.string().datetime({ offset: true }).nullable().optional() })),
    (c) => handled(c, () => approvePost(db, c.req.param('id'), c.get('user').id, c.req.valid('json').scheduledAt)),
  )

  app.put(
    '/:id/time',
    can('update', 'Workspace'),
    zValidator('json', z.object({ scheduledAt: z.string().datetime({ offset: true }) })),
    (c) => handled(c, () => movePost(db, c.req.param('id'), new Date(c.req.valid('json').scheduledAt))),
  )
  app.post('/:id/retry', can('update', 'Workspace'), (c) => handled(c, () => retryPost(db, c.req.param('id'))))

  // Giveaway draws on a posted post: a random commenter, picked in code; every draw is kept.
  app.get('/:id/giveaway', can('read', 'Workspace'), async (c) =>
    c.json(await listGiveawayDraws(db, c.req.param('id'))),
  )
  app.post(
    '/:id/giveaway',
    can('update', 'Workspace'),
    zValidator('json', z.object({ mustInclude: z.string().trim().max(60).optional() })),
    async (c) => {
      try {
        const draw = await drawGiveaway(db, c.req.param('id'), {
          mustInclude: c.req.valid('json').mustInclude,
          userId: c.get('user').id,
        })
        return c.json(draw, 201)
      } catch (err) {
        if (err instanceof GiveawayError) return c.json({ error: err.message }, 409)
        throw err
      }
    },
  )

  app.delete('/:id', can('update', 'Workspace'), (c) =>
    handled(c, async () => {
      await deletePost(db, c.req.param('id'))
      return { ok: true }
    }),
  )

  return app
}
