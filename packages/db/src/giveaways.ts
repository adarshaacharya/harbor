import { randomInt } from 'node:crypto'
import type { GiveawayDraw } from '@harbor/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { Db } from './index.ts'
import { giveawayDraws, posts, socialComments } from './schema.ts'

const toItem = (r: typeof giveawayDraws.$inferSelect): GiveawayDraw => ({
  id: r.id,
  mustInclude: r.mustInclude,
  entries: r.entries,
  winner: r.winnerName || r.winnerText ? { name: r.winnerName, comment: r.winnerText } : null,
  createdAt: r.createdAt.toISOString(),
})

export class GiveawayError extends Error {}

/**
 * Picks one commenter at random (in code, never by the AI): everyone who commented on the post on Facebook or
 * Instagram, once each by their first comment, leaving out the shop itself and hidden comments; with `mustInclude`,
 * only comments that contain it. The draw is kept, winner or not.
 */
export async function drawGiveaway(db: Db, postId: string, opts: { mustInclude?: string; userId?: string | null }) {
  const [post] = await db.select({ results: posts.results }).from(posts).where(eq(posts.id, postId))
  if (!post) throw new GiveawayError('Post not found')
  const live = post.results.filter((r) => r.externalId && (r.channel === 'facebook' || r.channel === 'instagram'))
  if (!live.length) throw new GiveawayError('Only Facebook and Instagram posts have comments to draw from')
  const words = opts.mustInclude?.trim() || null
  const { rows } = await db.execute<{ id: string; from_name: string | null; text: string }>(sql`
    select distinct on (from_id) id, from_name, text from ${socialComments}
    where post_id in (${sql.join(
      live.map((r) => sql`${r.externalId}`),
      sql`, `,
    )})
      and hidden_at is null
      and from_id <> account_id
      ${words ? sql`and text ilike ${`%${words.replace(/[\\%_]/g, '\\$&')}%`}` : sql``}
    order by from_id, created_at`)
  const winner = rows.length ? rows[randomInt(rows.length)] : undefined
  const [row] = await db
    .insert(giveawayDraws)
    .values({
      postId,
      mustInclude: words,
      entries: rows.length,
      winnerCommentId: winner?.id ?? null,
      winnerName: winner?.from_name ?? null,
      winnerText: winner?.text ?? null,
      drawnByUserId: opts.userId ?? null,
    })
    .returning()
  if (!row) throw new Error('Draw not saved')
  return toItem(row)
}

/** A post's draws, newest first. */
export async function listGiveawayDraws(db: Db, postId: string) {
  const rows = await db
    .select()
    .from(giveawayDraws)
    .where(and(eq(giveawayDraws.postId, postId)))
    .orderBy(desc(giveawayDraws.createdAt))
  return rows.map(toItem)
}
