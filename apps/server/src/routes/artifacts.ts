import {
  ARTIFACT_TEMPLATES,
  ArtifactProblem,
  answerArtifact,
  artifactCard,
  draftArtifact,
  startArtifact,
} from '@harbor/ai'
import {
  and,
  artifactRuns,
  artifacts,
  contacts,
  conversations,
  type Db,
  desc,
  eq,
  gt,
  inboxes,
  isNotNull,
  ne,
  orders,
  playbooks,
  type Queue,
  sendAiMessage,
  skillVersions,
  sql,
  users,
} from '@harbor/db'
import {
  type ArtifactDefinition,
  type ArtifactItem,
  artifactNeedsOrder,
  artifactProblems,
  createArtifactBody,
  MAX_COMPARE_PRODUCTS,
  redraftArtifactBody,
  saveArtifactDraftBody,
} from '@harbor/shared'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AuthEnv } from '../auth.ts'
import { can } from '../authorize.ts'

type Row = typeof artifacts.$inferSelect

/** A skill's words as one text to draft from: its name, when, steps and extra lines. */
const skillWords = (p: typeof playbooks.$inferSelect) =>
  [
    `${p.name}. Use when: ${p.trigger}`,
    p.instructions,
    p.tone && `Tone: ${p.tone}`,
    ...p.handOver.map((l) => `Hand over when: ${l}`),
  ]
    .filter(Boolean)
    .join('\n')

/**
 * Artifacts on the owner's side: the list with how each is doing, drafting one (from a Library template, a skill or
 * a line of words), editing its JSON, approving it, and trying it on a real order (nothing is booked).
 */
export function artifactRoutes({ db, boss }: { db: Db; boss: Queue }) {
  const app = new Hono<AuthEnv>()

  const toItem = async (row: Row): Promise<ArtifactItem> => {
    const [skill] = row.playbookId
      ? await db
          .select({ id: playbooks.id, name: playbooks.name })
          .from(playbooks)
          .where(eq(playbooks.id, row.playbookId))
      : []
    const [approver] = row.approvedBy
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, row.approvedBy))
      : []
    const since = new Date(Date.now() - 7 * 86_400_000)
    const [stats] = await db
      .select({
        opened: sql<number>`count(*)::int`,
        finished: sql<number>`(count(*) filter (where ${artifactRuns.status} = 'done'))::int`,
        taps: sql<
          number | null
        >`avg(jsonb_array_length(${artifactRuns.steps})) filter (where ${artifactRuns.status} = 'done')`,
      })
      .from(artifactRuns)
      .where(and(eq(artifactRuns.artifactId, row.id), eq(artifactRuns.test, false), gt(artifactRuns.startedAt, since)))
    const def = row.definition ?? row.draft
    return {
      id: row.id,
      key: row.key,
      name: def?.title ?? row.key,
      skill: skill ? { ...skill, version: row.skillVersion } : null,
      definition: row.definition,
      draft: row.draft,
      draftNotes: row.draftNotes,
      version: row.version,
      enabled: row.enabled,
      approvedBy: approver?.name ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      stats: {
        opened: stats?.opened ?? 0,
        finished: stats?.finished ?? 0,
        taps: stats?.taps === null || stats?.taps === undefined ? null : Math.round(Number(stats.taps) * 10) / 10,
      },
    }
  }
  const byId = async (id: string) => (await db.select().from(artifacts).where(eq(artifacts.id, id)))[0]
  const problem = (err: unknown) => (err instanceof ArtifactProblem || err instanceof Error ? err.message : 'Failed')

  app.get('/', can('read', 'Workspace'), async (c) => {
    const rows = await db.select().from(artifacts).orderBy(desc(artifacts.createdAt))
    const used = new Set(rows.map((r) => r.key))
    return c.json({
      artifacts: await Promise.all(rows.map(toItem)),
      // The Library's ready ones not added yet.
      templates: Object.entries(ARTIFACT_TEMPLATES)
        .filter(([key]) => !used.has(key))
        .map(([key, t]) => ({ key, name: t.name, opensOn: t.definition.opens_on })),
    })
  })

  app.get('/:id', can('read', 'Workspace'), async (c) => {
    const row = await byId(c.req.param('id'))
    return row ? c.json(await toItem(row)) : c.notFound()
  })

  // A new artifact as a draft: a template as it is, or drafted by the AI from a skill or a line of words.
  app.post('/', can('update', 'Workspace'), zValidator('json', createArtifactBody), async (c) => {
    const body = c.req.valid('json')
    try {
      if ('template' in body) {
        const template = ARTIFACT_TEMPLATES[body.template]
        if (!template) return c.json({ error: 'No such template' }, 404)
        const [row] = await db
          .insert(artifacts)
          .values({ key: body.template, draft: template.definition })
          .onConflictDoNothing()
          .returning()
        if (!row) return c.json({ error: 'It’s already added' }, 409)
        return c.json(await toItem(row), 201)
      }
      const [skill] =
        'playbookId' in body ? await db.select().from(playbooks).where(eq(playbooks.id, body.playbookId)) : []
      if ('playbookId' in body && !skill) return c.json({ error: 'Skill not found' }, 404)
      const draft = await draftArtifact({ words: skill ? skillWords(skill) : 'words' in body ? body.words : '' })
      const key = await freeKey(db, draft.definition.artifact)
      const version = skill ? (await skillVersions(db, [skill.id])).get(skill.id)?.version : undefined
      const [row] = await db
        .insert(artifacts)
        .values({
          key,
          playbookId: skill?.id ?? null,
          skillVersion: version ?? null,
          draft: { ...draft.definition, artifact: key },
          draftNotes: { lines: draft.lines, answers: [], sources: draft.sources, question: draft.question },
        })
        .returning()
      if (!row) throw new Error('artifact insert failed')
      return c.json(await toItem(row), 201)
    } catch (err) {
      return c.json({ error: problem(err) }, 400)
    }
  })

  // The owner's own JSON: checked with the same rules as a draft, then kept as the waiting version.
  app.put('/:id/draft', can('update', 'Workspace'), zValidator('json', saveArtifactDraftBody), async (c) => {
    const row = await byId(c.req.param('id'))
    if (!row) return c.notFound()
    const { definition } = c.req.valid('json')
    const problems = artifactProblems(definition)
    if (problems.length) return c.json({ error: problems[0]?.problem, problems }, 400)
    const [saved] = await db
      .update(artifacts)
      .set({ draft: { ...definition, artifact: row.key }, updatedAt: new Date() })
      .where(eq(artifacts.id, row.id))
      .returning()
    return c.json(await toItem(saved ?? row))
  })

  // Drafted again: from the skill's current words (or the first words), with a change asked for or an answer to the
  // AI's question.
  app.post('/:id/redraft', can('update', 'Workspace'), zValidator('json', redraftArtifactBody), async (c) => {
    const row = await byId(c.req.param('id'))
    if (!row) return c.notFound()
    const { change, answer } = c.req.valid('json')
    const [skill] = row.playbookId ? await db.select().from(playbooks).where(eq(playbooks.id, row.playbookId)) : []
    const notes = row.draftNotes
    const answers = [...(notes?.answers ?? []), ...(answer ? [`${notes?.question?.text ?? ''} ${answer}`.trim()] : [])]
    const words = skill
      ? skillWords(skill)
      : (notes?.lines.slice(0, notes.lines.length - (notes.answers?.length ?? 0)).join('\n') ?? row.key)
    try {
      const draft = await draftArtifact({ words, start: row.draft ?? row.definition ?? undefined, change, answers })
      const version = skill ? (await skillVersions(db, [skill.id])).get(skill.id)?.version : undefined
      const [saved] = await db
        .update(artifacts)
        .set({
          draft: { ...draft.definition, artifact: row.key },
          draftNotes: { lines: draft.lines, answers, sources: draft.sources, question: draft.question },
          ...(version ? { skillVersion: version } : {}),
          updatedAt: new Date(),
        })
        .where(eq(artifacts.id, row.id))
        .returning()
      return c.json(await toItem(saved ?? row))
    } catch (err) {
      return c.json({ error: problem(err) }, 400)
    }
  })

  // The waiting version becomes the one customers get, and the artifact is turned on.
  app.post('/:id/approve', can('update', 'Workspace'), async (c) => {
    const row = await byId(c.req.param('id'))
    if (!row) return c.notFound()
    if (!row.draft) return c.json({ error: 'Nothing new to approve' }, 400)
    const problems = artifactProblems(row.draft)
    if (problems.length) return c.json({ error: problems[0]?.problem, problems }, 400)
    const [saved] = await db
      .update(artifacts)
      .set({
        definition: row.draft,
        draft: null,
        draftNotes: null,
        version: row.version + 1,
        enabled: true,
        approvedBy: c.get('user').id,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(artifacts.id, row.id))
      .returning()
    return c.json(await toItem(saved ?? row))
  })

  app.post('/:id/enabled', can('update', 'Workspace'), zValidator('json', z.object({ on: z.boolean() })), async (c) => {
    const row = await byId(c.req.param('id'))
    if (!row) return c.notFound()
    if (c.req.valid('json').on && !row.definition) return c.json({ error: 'Approve it first' }, 400)
    const [saved] = await db
      .update(artifacts)
      .set({ enabled: c.req.valid('json').on, updatedAt: new Date() })
      .where(eq(artifacts.id, row.id))
      .returning()
    return c.json(await toItem(saved ?? row))
  })

  app.delete('/:id', can('update', 'Workspace'), async (c) => {
    await db.delete(artifacts).where(eq(artifacts.id, c.req.param('id')))
    return c.body(null, 204)
  })

  // Orders it can be tried on: recent ones with a chat (the run reads the order as that customer would).
  app.get('/:id/orders', can('read', 'Workspace'), async (c) => {
    const rows = await db
      .select({ number: orders.number, status: orders.status, customer: contacts.name })
      .from(orders)
      .leftJoin(contacts, eq(contacts.id, orders.contactId))
      .where(and(isNotNull(orders.conversationId), ne(orders.status, 'cancelled')))
      .orderBy(desc(orders.createdAt))
      .limit(20)
    return c.json(rows)
  })

  // Trying it as a customer would: the waiting version (or the one in use), on a real order. Nothing is booked.
  app.post(
    '/:id/try',
    can('update', 'Workspace'),
    zValidator('json', z.object({ orderNumber: z.number().int().positive().optional(), productIds })),
    async (c) => {
      const row = await byId(c.req.param('id'))
      if (!row) return c.notFound()
      const definition: ArtifactDefinition | null = row.draft ?? row.definition
      if (!definition) return c.json({ error: 'Nothing to try yet' }, 400)
      const { orderNumber, productIds: products } = c.req.valid('json')
      const [order] = orderNumber
        ? await db
            .select({ conversationId: orders.conversationId, contactId: orders.contactId })
            .from(orders)
            .where(eq(orders.number, orderNumber))
        : []
      if (artifactNeedsOrder(definition) && !order?.conversationId)
        return c.json({ error: 'Pick an order that has a chat' }, 400)
      try {
        return c.json(
          await startArtifact({
            artifactId: row.id,
            definition,
            conversationId: order?.conversationId ?? undefined,
            contactId: order?.contactId ?? undefined,
            orderNumber,
            products: products?.map((id) => ({ id })),
            test: true,
          }),
        )
      } catch (err) {
        return c.json({ error: problem(err) }, 400)
      }
    },
  )

  // A teammate sends the card into a chat themselves (helping with a return, say): the customer taps through it.
  app.post(
    '/:id/send',
    can('update', 'Conversation'),
    zValidator(
      'json',
      z.object({ conversationId: z.uuid(), orderNumber: z.number().int().positive().optional(), productIds }),
    ),
    async (c) => {
      const row = await byId(c.req.param('id'))
      if (!row?.definition || !row.enabled) return c.json({ error: 'Turn it on first' }, 400)
      const { conversationId, orderNumber, productIds: products } = c.req.valid('json')
      const [chat] = await db
        .select({ contactId: conversations.contactId, channel: inboxes.channel })
        .from(conversations)
        .innerJoin(inboxes, eq(inboxes.id, conversations.inboxId))
        .where(eq(conversations.id, conversationId))
      if (!chat) return c.json({ error: 'Chat not found' }, 404)
      // Website chat draws the card; WhatsApp, Instagram, Messenger and email get its steps as messages.
      const here = chat.channel === 'widget' ? 'web' : chat.channel
      if (!row.definition.channels.some((ch) => ch === here))
        return c.json({ error: 'This artifact isn’t made for this chat’s channel' }, 400)
      if (artifactNeedsOrder(row.definition) && !orderNumber) return c.json({ error: 'Pick their order' }, 400)
      try {
        await db
          .update(artifactRuns)
          .set({ status: 'left', endedAt: new Date() })
          .where(and(eq(artifactRuns.conversationId, conversationId), eq(artifactRuns.status, 'open')))
        const card = await startArtifact({
          artifactId: row.id,
          conversationId,
          contactId: chat.contactId,
          orderNumber,
          products: products?.map((id) => ({ id })),
        })
        await sendAiMessage(db, boss, {
          conversationId,
          text: '',
          senderUserId: c.get('user').id,
          artifactRunId: card.runId,
        })
        return c.json(card, 201)
      } catch (err) {
        return c.json({ error: problem(err) }, 400)
      }
    },
  )

  // A tap or typed answer in the owner's try (only on their own test runs).
  app.post(
    '/runs/:runId/answer',
    can('update', 'Workspace'),
    zValidator('json', z.object({ answer: z.string().min(1).max(500) })),
    async (c) => {
      const runId = c.req.param('runId')
      const [run] = await db.select({ test: artifactRuns.test }).from(artifactRuns).where(eq(artifactRuns.id, runId))
      if (!run?.test) return c.notFound()
      try {
        return c.json(await answerArtifact(runId, c.req.valid('json').answer))
      } catch (err) {
        if (err instanceof ArtifactProblem) return c.json({ error: err.message, card: await artifactCard(runId) }, 400)
        throw err
      }
    },
  )

  return app
}

/** The products a compare step lines up, picked by hand (trying it, or a teammate sending it). */
const productIds = z.array(z.uuid()).max(MAX_COMPARE_PRODUCTS).optional()

/** A free key for a new artifact: the AI's name, or with a number when taken. */
async function freeKey(db: Db, base: string) {
  const taken = new Set((await db.select({ key: artifacts.key }).from(artifacts)).map((r) => r.key))
  let key = base
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`.slice(0, 32)
  return key
}
