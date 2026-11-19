import { zValidator } from '@hono/zod-validator'
import { rewritePostWords, writePostWords } from '@omni/ai'
import type { Db } from '@omni/db'
import { postInsights } from '@omni/posts/insights'
import {
  approvePost,
  deletePost,
  getPost,
  listPosts,
  PostProblem,
  postAccounts,
  retryPost,
  savePost,
} from '@omni/posts/service'
import { INSIGHTS_RANGES, POST_CHANNELS, POST_REWRITE_MODES, postBody } from '@omni/shared'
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
      }),
    ),
    async (c) => {
      const input = c.req.valid('json')
      if (!input.productIds.length && !input.idea)
        return c.json({ error: 'Pick the products it shows, or write a line about it' }, 400)
      return c.json(await writePostWords(db, input))
    },
  )

  // Insights for the period asked for, against the one before it.
  app.get(
    '/insights',
    can('read', 'Workspace'),
    zValidator('query', z.object({ range: z.enum(INSIGHTS_RANGES).default('7d') })),
    async (c) => c.json(await postInsights(db, c.req.valid('query').range)),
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

  app.post('/:id/retry', can('update', 'Workspace'), (c) => handled(c, () => retryPost(db, c.req.param('id'))))

  app.delete('/:id', can('update', 'Workspace'), (c) =>
    handled(c, async () => {
      await deletePost(db, c.req.param('id'))
      return { ok: true }
    }),
  )

  return app
}
