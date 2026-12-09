import { metaAdapter } from '@harbor/channels'
import { commentRules, type Db, desc, eq, metaCredentials, socialComments, sql } from '@harbor/db'
import { type CommentRule, commentRuleBody, type SocialCommentItem } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

// "Replied" = the customer wrote in the chat after the comment that started it.
const statsQuery = sql<{ rule_id: string; matched: number; sent: number; replied: number }>`
  select sc.rule_id,
    count(*)::int as matched,
    (count(*) filter (where sc.dm_status = 'sent'))::int as sent,
    (count(*) filter (where sc.dm_status = 'sent' and exists (select 1 from messages m
      where m.conversation_id = sc.conversation_id and m.direction = 'inbound' and m.created_at > sc.created_at)))::int as replied
  from social_comments sc where sc.rule_id is not null group by sc.rule_id`

const toRule = (row: typeof commentRules.$inferSelect, stats?: CommentRule['stats']): CommentRule => ({
  id: row.id,
  name: row.name,
  channel: row.channel,
  postId: row.postId,
  postCaption: row.postCaption,
  postImage: row.postImage,
  keywords: row.keywords,
  meaning: row.meaning,
  replyMode: row.replyMode,
  route: row.route,
  message: row.message,
  productId: row.productId,
  publicReply: row.publicReply,
  enabled: row.enabled,
  stats: stats ?? { matched: 0, sent: 0, replied: 0 },
  createdAt: row.createdAt.toISOString(),
})

/** Comment-to-DM rules, the comments they acted on, and the posts they can watch. */
export function commentRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get('/rules', can('read', 'Workspace'), async (c) => {
    const [rows, stats] = await Promise.all([
      db.select().from(commentRules).orderBy(desc(commentRules.createdAt)),
      db.execute<{ rule_id: string; matched: number; sent: number; replied: number }>(statsQuery),
    ])
    const byRule = new Map(stats.rows.map((s) => [s.rule_id, s]))
    return c.json(rows.map((r) => toRule(r, byRule.get(r.id))))
  })

  app.post('/rules', can('update', 'Workspace'), zValidator('json', commentRuleBody), async (c) => {
    const [row] = await db.insert(commentRules).values(c.req.valid('json')).returning()
    if (!row) return c.json({ error: 'Could not save the rule' }, 500)
    return c.json(toRule(row), 201)
  })

  app.put('/rules/:id', can('update', 'Workspace'), zValidator('json', commentRuleBody), async (c) => {
    const [row] = await db
      .update(commentRules)
      .set(c.req.valid('json'))
      .where(eq(commentRules.id, c.req.param('id')))
      .returning()
    if (!row) return c.json({ error: 'Rule not found' }, 404)
    return c.json(toRule(row))
  })

  app.delete('/rules/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(commentRules).where(eq(commentRules.id, c.req.param('id')))
    return c.json({ ok: true })
  })

  app.get('/', can('read', 'Workspace'), async (c) => {
    const rows = await db
      .select({ comment: socialComments, ruleName: commentRules.name })
      .from(socialComments)
      .leftJoin(commentRules, eq(commentRules.id, socialComments.ruleId))
      .orderBy(desc(socialComments.createdAt))
      .limit(50)
    return c.json(
      rows.map(
        ({ comment: s, ruleName }): SocialCommentItem => ({
          id: s.id,
          channel: s.channel,
          postId: s.postId,
          fromName: s.fromName,
          text: s.text,
          ruleName,
          dmStatus: s.dmStatus,
          dmError: s.dmError,
          conversationId: s.conversationId,
          hidden: Boolean(s.hiddenAt),
          reply: s.reply,
          createdAt: s.createdAt.toISOString(),
        }),
      ),
    )
  })

  /** The comment and the Meta adapter for its account, or why it can't be acted on. */
  const onMeta = async (id: string) => {
    const [comment] = await db.select().from(socialComments).where(eq(socialComments.id, id))
    if (!comment) return { error: 'Comment not found' } as const
    const credentials = await metaCredentials(db, comment.channel)
    const adapter = credentials && metaAdapter(comment.channel, credentials)
    if (!adapter?.replyToComment || !adapter.hideComment) return { error: 'Connect this channel first' } as const
    return { comment, adapter } as const
  }

  // A teammate's public reply under a comment, posted as the Page or account.
  app.post(
    '/:id/reply',
    can('create', 'Message'),
    zValidator('json', z.object({ text: z.string().trim().min(1).max(2000) })),
    async (c) => {
      const found = await onMeta(c.req.param('id'))
      if ('error' in found) return c.json({ error: found.error }, 400)
      const { text } = c.req.valid('json')
      try {
        await found.adapter.replyToComment?.({ commentId: found.comment.commentId, text })
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : 'Meta didn’t take the reply' }, 502)
      }
      await db
        .update(socialComments)
        .set({ reply: text, repliedAt: new Date() })
        .where(eq(socialComments.id, found.comment.id))
      return c.json({ ok: true })
    },
  )

  // Hide a comment (spam, rude) or show it again; Meta keeps it visible to its writer.
  app.post('/:id/hide', can('create', 'Message'), zValidator('json', z.object({ hidden: z.boolean() })), async (c) => {
    const found = await onMeta(c.req.param('id'))
    if ('error' in found) return c.json({ error: found.error }, 400)
    const { hidden } = c.req.valid('json')
    try {
      await found.adapter.hideComment?.({ commentId: found.comment.commentId, hidden })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Meta didn’t hide it' }, 502)
    }
    await db
      .update(socialComments)
      .set({ hiddenAt: hidden ? new Date() : null })
      .where(eq(socialComments.id, found.comment.id))
    return c.json({ ok: true })
  })

  // Recent posts of a connected account, so a rule can watch one post. Empty until the account has an inbox.
  app.get(
    '/posts',
    can('read', 'Workspace'),
    zValidator('query', z.object({ channel: z.enum(['instagram', 'messenger']) })),
    async (c) => {
      const { channel } = c.req.valid('query')
      const credentials = await metaCredentials(db, channel)
      const adapter = credentials && metaAdapter(channel, credentials)
      if (!adapter?.listPosts || !credentials?.accountId)
        return c.json({ posts: [], error: 'Connect this channel first' })
      try {
        return c.json({ posts: await adapter.listPosts(credentials.accountId, 18), error: null })
      } catch (err) {
        return c.json({ posts: [], error: err instanceof Error ? err.message : 'Could not load posts' })
      }
    },
  )

  return app
}
