import { and, answerQuestion, type Db, desc, eq, ownerQuestions, sendQuestionDraft, users } from '@harbor/db'
import { answerQuestionBody, type OwnerAnswerJob, type OwnerQuestion, QUEUES } from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import type { PgBoss } from 'pg-boss'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { forbidden } from '../authorize.ts'

/** Questions the AI asked the team about a chat; answering one has the AI pass it on to the customer. */
export function questionRoutes({ db, boss }: { db: Db; boss: PgBoss }) {
  const app = new Hono<AuthEnv>()

  app.get('/', zValidator('query', z.object({ conversationId: z.uuid() })), async (c) => {
    const rows = await db
      .select({ q: ownerQuestions, answeredBy: users.name })
      .from(ownerQuestions)
      .leftJoin(users, eq(users.id, ownerQuestions.answeredByUserId))
      .where(eq(ownerQuestions.conversationId, c.req.valid('query').conversationId))
      .orderBy(desc(ownerQuestions.createdAt))
      .limit(20)
    return c.json(
      rows.map(
        ({ q, answeredBy }): OwnerQuestion => ({
          id: q.id,
          conversationId: q.conversationId,
          question: q.question,
          draft: q.draft,
          status: q.status,
          answer: q.answer,
          answeredBy,
          createdAt: q.createdAt.toISOString(),
          answeredAt: q.answeredAt?.toISOString() ?? null,
        }),
      ),
    )
  })

  app.post('/:id/answer', zValidator('json', answerQuestionBody), async (c) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    const user = c.get('user')
    const answered = await answerQuestion(db, c.req.param('id'), c.req.valid('json').answer, user)
    if (!answered) return c.json({ error: 'This question was already answered' }, 409)
    await boss.send(QUEUES.ownerAnswer, { questionId: answered.id } satisfies OwnerAnswerJob, { retryLimit: 2 })
    return c.json({ ok: true })
  })

  // The team agrees with the AI's draft: it goes to the customer as written.
  app.post('/:id/send-draft', async (c) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    const sent = await sendQuestionDraft(db, boss, c.req.param('id'), c.get('user'))
    return sent ? c.json({ ok: true }) : c.json({ error: 'This question was already answered' }, 409)
  })

  // Handled some other way (a teammate replied to the customer directly).
  app.post('/:id/dismiss', async (c) => {
    if (!c.get('ability').can('update', 'Conversation')) return forbidden(c)
    await db
      .update(ownerQuestions)
      .set({ status: 'dismissed' })
      .where(and(eq(ownerQuestions.id, c.req.param('id')), eq(ownerQuestions.status, 'pending')))
    return c.json({ ok: true })
  })

  return app
}
