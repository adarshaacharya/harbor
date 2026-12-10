import {
  addHardCases,
  createTestChat,
  createTestFromTurns,
  listTestChats,
  runRoutine,
  runTestChats,
  runTestChatsWith,
  runTestsFor,
  tryLearning,
} from '@harbor/ai'
import {
  aiSettings,
  and,
  asActor,
  clearAiSettingsCache,
  type Db,
  desc,
  eq,
  getAiSettings,
  inArray,
  knowledgeSources,
  learnings,
  playbooks,
  rebuildChunks,
  routineRuns,
  routines,
  sql,
  testChats,
} from '@harbor/db'
import {
  approveLearningBody,
  createTestChatBody,
  type LearnedSkill,
  type Learning,
  testFromTurnsBody,
  updateTestChatBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

const runTestsQuery = z.object({
  agent: z.string().min(1).max(60).optional(),
  source: z.enum(['own', 'chat', 'pack']).optional(),
  test: z.uuid().optional(),
})
const hardCasesQuery = z.object({ agent: z.string().min(1).max(60) })

const toItem = (r: typeof learnings.$inferSelect): Learning => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  title: r.title,
  trigger: r.trigger,
  content: r.content,
  reason: r.reason,
  conversationIds: r.conversationIds,
  count: r.count,
  playbookId: r.playbookId,
  knowledgeSourceId: r.knowledgeSourceId,
  outcome: r.outcome,
  outcomeNote: r.outcomeNote,
  createdAt: r.createdAt.toISOString(),
})

/** Skills and knowledge the AI suggests from experience, and the skills it has learned so far. */
export function learningRoutes({ db }: { db: Db }) {
  const app = new Hono<AuthEnv>()

  app.get(
    '/',
    zValidator('query', z.object({ status: z.enum(['proposed', 'decided']).default('proposed') })),
    async (c) => {
      const decided = c.req.valid('query').status === 'decided'
      const rows = await db
        .select()
        .from(learnings)
        .where(decided ? inArray(learnings.status, ['approved', 'rejected']) : eq(learnings.status, 'proposed'))
        // Waiting ones biggest first: how many chats each would have helped.
        .orderBy(...(decided ? [] : [desc(learnings.count)]), desc(learnings.createdAt))
        .limit(100)
      return c.json(rows.map(toItem))
    },
  )

  // Learned skills with how they worked: uses, and chats that ended in an order within three days.
  app.get('/skills', async (c) => {
    const { rows } = await db.execute<{
      id: string
      name: string
      trigger: string
      instructions: string
      enabled: boolean
      uses: number
      led_to_order: number
      created_at: Date
    }>(sql`
      select p.id, p.name, p.trigger, p.instructions, p.enabled, p.created_at,
        (select count(*)::int from playbook_runs r where r.playbook_id = p.id) as uses,
        (select count(distinct r.conversation_id)::int from playbook_runs r join orders o on o.conversation_id = r.conversation_id
          and o.created_at between r.created_at and r.created_at + interval '3 days' and o.status <> 'cancelled'
          where r.playbook_id = p.id) as led_to_order
      from playbooks p where p.source = 'ai' order by p.created_at desc`)
    return c.json(
      rows.map(
        (r): LearnedSkill => ({
          id: r.id,
          name: r.name,
          trigger: r.trigger,
          instructions: r.instructions,
          enabled: r.enabled,
          uses: r.uses,
          ledToOrder: r.led_to_order,
          createdAt: new Date(r.created_at).toISOString(),
        }),
      ),
    )
  })

  // The latest run of the "Learn from today's chats" routine.
  app.get('/rounds', async (c) => {
    const [latest] = await db
      .select({ run: routineRuns })
      .from(routineRuns)
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(eq(routines.templateKey, 'learning'))
      .orderBy(desc(routineRuns.startedAt))
      .limit(1)
    return c.json(
      latest
        ? {
            status: latest.run.status === 'running' ? 'running' : latest.run.status === 'failed' ? 'failed' : 'done',
            summary: latest.run.report || latest.run.error || '',
            createdAt: latest.run.startedAt.toISOString(),
          }
        : null,
    )
  })

  app.post('/run', can('update', 'Workspace'), async (c) => {
    const [routine] = await db.select({ id: routines.id }).from(routines).where(eq(routines.templateKey, 'learning'))
    if (!routine)
      return c.json({ error: 'Add the “Learn from this week’s chats” routine on the Routines page first' }, 409)
    const result = await runRoutine({ routineId: routine.id, source: 'manual', key: `manual:${Date.now()}` })
    if (!result) return c.json({ error: 'Could not start the learning run' }, 409)
    if (result.run.status === 'failed') return c.json({ error: result.run.error ?? 'The learning run failed' }, 502)
    return c.json({ suggested: result.run.actions.filter((a) => a.kind === 'suggested').length })
  })

  // Approving turns a skill into a playbook the AI follows, and knowledge into knowledge. An answered gap becomes
  // either: one fixed answer (knowledge) or steps (a skill), as the owner chose.
  app.post('/:id/approve', can('update', 'Workspace'), zValidator('json', approveLearningBody), async (c) => {
    const [item] = await db
      .select()
      .from(learnings)
      .where(and(eq(learnings.id, c.req.param('id')), eq(learnings.status, 'proposed')))
    if (!item) return c.json({ error: 'Already decided' }, 409)
    const { title, trigger, content, saveAs } = c.req.valid('json')
    const decided = { status: 'approved' as const, decidedByUserId: c.get('user').id, decidedAt: new Date() }
    const asSkill = item.kind === 'skill' || (item.kind === 'gap' && saveAs === 'skill')
    if (asSkill && !trigger) return c.json({ error: 'Say when the skill applies' }, 400)
    // The AI wrote it and the owner approved it: its versions say so, with the suggestion as the reason.
    await asActor({ kind: 'ai', agentKey: 'learning', reason: `Suggestion approved: ${item.title}` }, async () => {
      if (item.kind === 'retire') {
        // Turned off, not deleted: it can be turned back on in Skills.
        if (item.playbookId)
          await db
            .update(playbooks)
            .set({ enabled: false, updatedAt: new Date() })
            .where(eq(playbooks.id, item.playbookId))
        await db.update(learnings).set(decided).where(eq(learnings.id, item.id))
      } else if (asSkill && trigger) {
        // A suggestion for a skill the shop has changes that skill (its old words stay in its history, to undo).
        const [playbook] = item.playbookId
          ? await db
              .update(playbooks)
              .set({ trigger, instructions: content, source: 'ai', updatedAt: new Date() })
              .where(eq(playbooks.id, item.playbookId))
              .returning({ id: playbooks.id })
          : await db
              .insert(playbooks)
              .values({ name: title.slice(0, 80), trigger, instructions: content, source: 'ai', enabled: true })
              .returning({ id: playbooks.id })
        await db
          .update(learnings)
          .set({ ...decided, playbookId: playbook?.id })
          .where(eq(learnings.id, item.id))
      } else {
        // A gap is approved with the team's answer: the question is the title, the answer the knowledge. A suggestion
        // for knowledge the shop has changes that knowledge instead.
        const [source] = item.knowledgeSourceId
          ? await db
              .update(knowledgeSources)
              .set({ title, content, updatedAt: new Date() })
              .where(eq(knowledgeSources.id, item.knowledgeSourceId))
              .returning()
          : await db
              .insert(knowledgeSources)
              .values({ kind: 'text', title, content, createdByUserId: c.get('user').id })
              .returning()
        if (source) await rebuildChunks(db, source.id, content, title)
        await db
          .update(learnings)
          .set({ ...decided, knowledgeSourceId: source?.id })
          .where(eq(learnings.id, item.id))
      }
    })
    clearAiSettingsCache()
    return c.json({ ok: true })
  })

  // Test chats: saved chats rerun weekly and before a suggestion is approved (see test-chats.ts).
  // ?agent= narrows to one customer agent's tests (the builder's Tests tab).
  app.get('/tests', can('read', 'Workspace'), async (c) => c.json(await listTestChats(c.req.query('agent'))))

  // Whether tests rerun after the owner's edits, and what the last run of all of them cost.
  const afterEdits = async () => {
    const [row] = await db
      .select({ on: aiSettings.testsAfterEdits, costUsd: aiSettings.testsRunCostUsd })
      .from(aiSettings)
    return { on: row?.on ?? false, costUsd: row?.costUsd ?? null }
  }
  app.get('/tests/after-edits', can('read', 'Workspace'), async (c) => c.json(await afterEdits()))
  app.put(
    '/tests/after-edits',
    can('update', 'Workspace'),
    zValidator('json', z.object({ on: z.boolean() })),
    async (c) => {
      await getAiSettings(db)
      // Turning it on counts only edits from now, so it doesn't rerun for old ones at once.
      await db.update(aiSettings).set({ testsAfterEdits: c.req.valid('json').on, testsAfterEditsAt: new Date() })
      return c.json(await afterEdits())
    },
  )

  app.post('/tests', can('update', 'Workspace'), zValidator('json', createTestChatBody), async (c) => {
    try {
      const row = await createTestChat(c.req.valid('json'), c.get('user').id)
      return c.json({ id: row?.id }, 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Could not save the test' }, 400)
    }
  })

  app.post('/tests/from-chat', can('update', 'Workspace'), zValidator('json', testFromTurnsBody), async (c) => {
    try {
      const row = await createTestFromTurns(c.req.valid('json'), c.get('user').id)
      return c.json({ id: row?.id }, 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Could not save the test' }, 400)
    }
  })

  app.patch('/tests/:id', can('update', 'Workspace'), zValidator('json', updateTestChatBody), async (c) => {
    const [row] = await db
      .update(testChats)
      .set({ ...c.req.valid('json'), updatedAt: new Date() })
      .where(eq(testChats.id, c.req.param('id')))
      .returning({ id: testChats.id })
    if (!row) return c.json({ error: 'Not found' }, 404)
    return c.json({ ok: true })
  })

  app.delete('/tests/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(testChats).where(eq(testChats.id, c.req.param('id')))
    return c.json({ ok: true })
  })

  // Run some tests now: ?agent= one agent's (sales for the Sales agent's own), &source= one kind, ?test= one test;
  // all of them with none.
  app.post('/tests/run', can('update', 'Workspace'), zValidator('query', runTestsQuery), async (c) => {
    const { agent, source, test } = c.req.valid('query')
    if (!agent && !source && !test) return c.json(await runTestChats('manual'))
    return c.json(await runTestsFor({ agentKey: agent === 'sales' ? null : agent, source, id: test }))
  })

  // The hard-case pack for one agent (sales for the Sales agent), each case once.
  app.post('/tests/hard-cases', can('update', 'Workspace'), zValidator('query', hardCasesQuery), async (c) => {
    const { agent } = c.req.valid('query')
    return c.json({ added: await addHardCases(agent === 'sales' ? null : agent) })
  })

  // Every test with the suggestion in place, before it's approved; nothing is saved.
  app.post('/:id/run-tests', can('update', 'Workspace'), zValidator('json', approveLearningBody), async (c) =>
    c.json(await runTestChatsWith(c.req.param('id'), c.req.valid('json'))),
  )

  // Replays the suggestion's chats with the change in place, in test mode: nothing is sent or saved.
  app.post('/:id/try', can('update', 'Workspace'), zValidator('json', approveLearningBody), async (c) =>
    c.json(await tryLearning(c.req.param('id'), c.req.valid('json'))),
  )

  app.post('/:id/reject', can('update', 'Workspace'), async (c) => {
    await db
      .update(learnings)
      .set({ status: 'rejected', decidedByUserId: c.get('user').id, decidedAt: new Date() })
      .where(and(eq(learnings.id, c.req.param('id')), eq(learnings.status, 'proposed')))
    return c.json({ ok: true })
  })

  return app
}
