import { Agent } from '@mastra/core/agent'
import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import {
  and,
  eq,
  getAiSettingsCached,
  getDb,
  getWorkspace,
  learningRounds,
  learnings,
  lt,
  shopDate,
  sql,
} from '@omni/db'
import { z } from 'zod'
import { resolveModel } from './sales-agent.ts'

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await getDb().execute<T & Record<string, unknown>>(query)).rows as T[]

/** At most this many suggestions per round: the owner reviews each one. */
const MAX_SUGGESTIONS = 5

/** The last messages of a chat as plain lines, for the agent to read. */
async function transcript(conversationId: string, limit = 14) {
  const lines = await rows<{ who: string; content: string }>(sql`
    select case when m.sender_type = 'contact' then 'Customer' when m.sender_type = 'ai' then 'AI'
      else 'Teammate' end as who, left(m.content, 400) as content
    from messages m where m.conversation_id = ${conversationId} and m.sender_type <> 'system' and not m.is_private
    order by m.created_at desc limit ${limit}`)
  return lines
    .reverse()
    .map((l) => `${l.who}: ${l.content}`)
    .join('\n')
}

const answeredQuestions = createTool({
  id: 'answered-questions',
  description: 'Questions the AI asked the team in the last 3 days, with the answers they gave.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{ conversation_id: string; question: string; answer: string }>(sql`
      select conversation_id, question, answer from owner_questions
      where status = 'answered' and answered_at > now() - interval '3 days' order by answered_at desc limit 15`),
})

const teammateTakeovers = createTool({
  id: 'teammate-takeovers',
  description:
    'Chats from the last 3 days where the AI handed over and a teammate then answered the customer: what was asked and what the teammate said.',
  inputSchema: z.object({}),
  execute: async () => {
    const chats = await rows<{ conversation_id: string; reason: string }>(sql`
      select distinct on (n.conversation_id) n.conversation_id, n.body as reason from notifications n
      where n.kind = 'handover' and n.created_at > now() - interval '3 days' and n.conversation_id is not null
        and exists (select 1 from messages m where m.conversation_id = n.conversation_id and m.sender_type = 'user'
          and not m.is_private and m.created_at > n.created_at)
      order by n.conversation_id, n.created_at desc limit 8`)
    return Promise.all(chats.map(async (c) => ({ ...c, chat: await transcript(c.conversation_id) })))
  },
})

const unansweredQuestions = createTool({
  id: 'unanswered-questions',
  description:
    'Customer messages from the last 7 days that the AI could not answer (it said a teammate would confirm or check), with the customer’s words.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{ conversation_id: string; customer: string; ai: string }>(sql`
      select a.conversation_id, left(q.content, 300) as customer, left(a.content, 300) as ai
      from messages a join lateral (select content from messages q where q.conversation_id = a.conversation_id
        and q.direction = 'inbound' and q.created_at < a.created_at order by q.created_at desc limit 1) q on true
      where a.sender_type = 'ai' and a.created_at > now() - interval '7 days'
        and a.content ~* '(teammate will (confirm|check|let you know|get back)|check with the team|not sure|don''t have that)'
      order by a.created_at desc limit 30`),
})

const ordersAfterLongChats = createTool({
  id: 'orders-after-long-chats',
  description: 'Orders the AI placed in the last 3 days after a long chat (8+ messages): how the sale went.',
  inputSchema: z.object({}),
  execute: async () => {
    const chats = await rows<{ conversation_id: string; number: number }>(sql`
      select o.conversation_id, o.number from orders o where o.created_by = 'ai' and o.conversation_id is not null
        and o.created_at > now() - interval '3 days'
        and (select count(*) from messages m where m.conversation_id = o.conversation_id) >= 8
      order by o.created_at desc limit 5`)
    return Promise.all(chats.map(async (c) => ({ ...c, chat: await transcript(c.conversation_id, 20) })))
  },
})

const alreadyKnown = createTool({
  id: 'already-known',
  description: 'What the AI already knows and does: knowledge titles, playbooks, and suggestions waiting for review.',
  inputSchema: z.object({}),
  execute: async () => ({
    knowledge: (await rows<{ title: string }>(sql`select title from knowledge_sources where enabled`)).map(
      (r) => r.title,
    ),
    playbooks: await rows<{ name: string; trigger: string }>(sql`select name, trigger from playbooks where enabled`),
    waitingForReview: await rows<{ kind: string; title: string }>(
      sql`select kind, title from learnings where status = 'proposed'`,
    ),
  }),
})

const suggest = createTool({
  id: 'suggest',
  description:
    'Suggest one thing for the owner to approve. kind "knowledge": a fact the AI should know (content = the fact, ' +
    'written as shop knowledge). kind "skill": a procedure the AI should follow (trigger = when it applies, content = ' +
    'the steps, written as instructions to the AI). kind "gap": a question customers ask that nobody has answered ' +
    '(content = the question as customers ask it, count = how many asked).',
  inputSchema: z.object({
    kind: z.enum(['knowledge', 'skill', 'gap']),
    title: z.string().min(3).max(120),
    trigger: z.string().max(500).optional(),
    content: z.string().min(3).max(3000),
    reason: z.string().min(5).max(300).describe('Why, for the owner, e.g. "You answered this for Hannah on Monday"'),
    conversationIds: z.array(z.string().uuid()).max(10),
    count: z.number().int().min(1).optional(),
  }),
  execute: async (input, context) => {
    const made = context.requestContext?.get('made') as string[] | undefined
    if ((made?.length ?? 0) >= MAX_SUGGESTIONS) return { ok: false, error: 'Enough suggestions for today' }
    if (input.kind === 'skill' && !input.trigger) return { ok: false, error: 'A skill needs a trigger' }
    const [same] = await rows<{ id: string }>(sql`
      select id from learnings where status = 'proposed' and kind = ${input.kind} and similarity(title, ${input.title}) > 0.5`)
    if (same) return { ok: false, error: 'A similar suggestion is already waiting' }
    await getDb()
      .insert(learnings)
      .values({
        kind: input.kind,
        title: input.title,
        trigger: input.trigger ?? null,
        content: input.content,
        reason: input.reason,
        conversationIds: input.conversationIds,
        count: input.count ?? 1,
      })
    made?.push(input.title)
    return { ok: true }
  },
})

/** Studies the shop's recent chats and suggests skills and knowledge, like a teammate writing up lessons. */
export const learningAgent = new Agent({
  id: 'learning-agent',
  name: 'Learning agent',
  instructions: async () => {
    const shop = await getWorkspace(getDb())
    return [
      `You help the AI assistant of ${shop.name} get better from experience. Study the recent chats, then suggest what it should learn. The owner approves every suggestion.`,
      'Look at: answered-questions, teammate-takeovers, unanswered-questions, orders-after-long-chats. Check already-known first so you never suggest what exists.',
      'Suggest with care (at most 5, only clear wins):',
      '- knowledge: a fact a teammate gave that will come up again (prices for bulk orders, delivery areas and charges, policies). Write it as a short, general fact, not about one customer.',
      '- skill: a procedure that worked or that teammates keep doing (e.g. how to handle a wholesale enquiry). trigger = when it applies; content = numbered steps for the AI using its tools (search-products, ask-owner, place-order, send-payment-link…).',
      '- gap: the same kind of question asked by 2+ customers that the AI could not answer and nobody has added to knowledge. content = the question; count = how many.',
      'Never include customers’ personal details. Never suggest anything already known or waiting for review.',
      'Finish with one or two plain sentences for the owner: what you looked at and what you suggested (or that nothing new came up).',
    ].join('\n')
  },
  model: async () => resolveModel(await getAiSettingsCached(getDb())),
  tools: {
    answeredQuestions,
    teammateTakeovers,
    unansweredQuestions,
    ordersAfterLongChats,
    alreadyKnown,
    suggest,
  },
})

/** Today's learning round in the current shop (once a day; `again` reruns it). */
export async function runLearningRound(options: { again?: boolean } = {}) {
  const db = getDb()
  const today = shopDate((await getWorkspace(db)).timezone)
  if (options.again) await db.delete(learningRounds).where(eq(learningRounds.ranOn, today))
  else
    await db
      .delete(learningRounds)
      .where(
        and(
          eq(learningRounds.ranOn, today),
          eq(learningRounds.status, 'running'),
          lt(learningRounds.createdAt, new Date(Date.now() - 600_000)),
        ),
      )
  const [claimed] = await db.insert(learningRounds).values({ ranOn: today }).onConflictDoNothing().returning()
  if (!claimed) return undefined
  try {
    const made: string[] = []
    const requestContext = new RequestContext<{ made: string[] }>()
    requestContext.set('made', made)
    const { getMastra } = await import('../index.ts')
    const result = await getMastra()
      .getAgentById('learning-agent')
      .generate('Do the learning round now.', { requestContext, maxSteps: 14 })
    const summary =
      result.steps
        .map((s) => s.text?.trim())
        .filter(Boolean)
        .at(-1) ?? result.text.trim()
    const [done] = await db
      .update(learningRounds)
      .set({ status: 'done', summary, aiTraceId: result.traceId ?? null })
      .where(eq(learningRounds.id, claimed.id))
      .returning()
    return { round: done, suggested: made.length }
  } catch (err) {
    await db
      .update(learningRounds)
      .set({ status: 'failed', summary: err instanceof Error ? err.message.slice(0, 300) : 'The round failed' })
      .where(eq(learningRounds.id, claimed.id))
    throw err
  }
}
