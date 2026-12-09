/**
 * What a comment rule does on a match. Ways it could go wrong: an "Ask me first" rule replies anyway (nobody saw it),
 * or holds nothing to approve; a "Send to team" rule replies, or the team never hears. No AI (a fixed message) and no
 * channel call (neither route sends anything).
 */
import { approvals, commentRules, eq, getDb, notifications, socialComments, sql } from '@harbor/db'
import { expect, it } from 'vitest'
import { processComment } from '../../../apps/worker/src/comments.ts'
import { inDevShop } from './shop.ts'

const noAdapters = {} as Parameters<typeof processComment>[1]

async function withRule(route: 'ask' | 'team', run: (commentId: string) => Promise<void>) {
  const db = getDb()
  const [rule] = await db
    .insert(commentRules)
    .values({ name: `Test ${route}`, keywords: ['zzprice'], message: 'Hi {name}, it is in stock.', route })
    .returning({ id: commentRules.id })
  const commentId = `test-${crypto.randomUUID()}`
  try {
    await run(commentId)
  } finally {
    await db.delete(approvals).where(sql`${approvals.payload}->>'fromName' = 'Test Commenter'`)
    await db.delete(socialComments).where(eq(socialComments.commentId, commentId))
    if (rule) await db.delete(commentRules).where(eq(commentRules.id, rule.id))
  }
}

const comment = (commentId: string) => ({
  kind: 'comment' as const,
  channel: 'instagram' as const,
  accountId: 'test-account',
  commentId,
  postId: 'test-post',
  from: 'test-from',
  fromName: 'Test Commenter',
  text: 'zzprice please',
  timestamp: new Date(),
})

it('holds the reply for an OK when its rule says ask me first', () =>
  inDevShop(() =>
    withRule('ask', async (commentId) => {
      const db = getDb()
      await processComment(db, noAdapters, comment(commentId))
      const [row] = await db.select().from(socialComments).where(eq(socialComments.commentId, commentId))
      expect(row?.dmStatus).toBe('held')
      const [ask] = await db
        .select()
        .from(approvals)
        .where(sql`${approvals.payload}->>'commentRowId' = ${row?.id ?? ''}`)
      expect(ask).toMatchObject({
        kind: 'comment_reply',
        status: 'pending',
        text: 'Hi Test, it is in stock.',
      })
    }),
  ))

it('sends nothing and tells the team when its rule says send to team', () =>
  inDevShop(() =>
    withRule('team', async (commentId) => {
      const db = getDb()
      const since = new Date()
      await processComment(db, noAdapters, comment(commentId))
      const [row] = await db.select().from(socialComments).where(eq(socialComments.commentId, commentId))
      expect(row?.dmStatus).toBe('team')
      const told = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          sql`${notifications.kind} = 'post' and ${notifications.createdAt} >= ${since} and ${notifications.body} like '%zzprice%'`,
        )
      expect(told.length).toBeGreaterThan(0)
      await db.delete(notifications).where(sql`${notifications.body} like '%zzprice%'`)
    }),
  ))
