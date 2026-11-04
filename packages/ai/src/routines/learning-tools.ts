import { createTool } from '@mastra/core/tools'
import { getDb, learnings, sql } from '@omni/db'
import type { RoutineRunItem } from '@omni/shared'
import { z } from 'zod'

type Action = RoutineRunItem['actions'][number]

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await getDb().execute<T & Record<string, unknown>>(query)).rows as T[]

/** At most this many suggestions per run: the owner reviews each one. */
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
    'What customers asked in the last 7 days that the AI may not have answered itself: questions it asked the team, ' +
    'chats it handed to a person (with why), and its recent replies that did not really answer (unsure, missing a ' +
    'fact, or passing to the team something it could have looked up, like the status of their order).',
  inputSchema: z.object({}),
  // Records of what happened, plus the replies themselves for the AI to judge: no list of phrases, so any wording
  // or language counts.
  execute: async () => {
    const recorded = await rows<{ conversation_id: string; customer: string; why: string }>(sql`
      select x.conversation_id, left(q.content, 300) as customer, left(x.why, 300) as why
      from (
        select conversation_id, question as why, created_at from owner_questions
        where created_at > now() - interval '7 days'
        union all
        select conversation_id, summary as why, created_at from ai_activity
        where kind = 'handed_over' and created_at > now() - interval '7 days' and conversation_id is not null
          and coalesce(data->>'handover', '') not in ('ai-limit', 'trick')
      ) x
      join lateral (select content from messages q where q.conversation_id = x.conversation_id
        and q.direction = 'inbound' and q.created_at <= x.created_at order by q.created_at desc limit 1) q on true
      order by x.created_at desc limit 30`)
    // With the customer's latest order and its status then, so the AI can tell a reply that passed to the team
    // something it could have looked up ("is my order confirmed?" when it already was).
    const replies = await rows<{
      conversation_id: string
      customer: string
      ai: string
      their_order: string | null
    }>(sql`
      select a.conversation_id, left(q.content, 300) as customer, left(a.content, 300) as ai,
        (select '#' || o.number || ' ' || o.status from orders o join conversations c on c.contact_id = o.contact_id
          where c.id = a.conversation_id and o.created_at < a.created_at order by o.created_at desc limit 1) as their_order
      from messages a join lateral (select content from messages q where q.conversation_id = a.conversation_id
        and q.direction = 'inbound' and q.created_at < a.created_at order by q.created_at desc limit 1) q on true
      where a.sender_type = 'ai' and not a.is_private and a.created_at > now() - interval '7 days'
      order by a.created_at desc limit 30`)
    // Each reply gets one small yes/no judgment, so the round reads only the misses (any wording, any language).
    const { judge } = await import('../guardrails/second-opinion.ts')
    const missed = await Promise.all(
      replies.map((r) =>
        judge(
          {
            instructions: 'Did the shop’s reply leave the customer’s question unanswered?',
            criteria: {
              true: 'It was unsure, lacked a fact, or passed to the team something it could have looked up or done itself (for example the status of their order, given as their_order).',
              false: 'It answered, or passing it to a person was really needed (a decision only the shop can make).',
            },
          },
          { customer: r.customer, reply: r.ai, their_order: r.their_order },
          'learning',
        ).catch(() => false),
      ),
    )
    return { askedTeamOrHandedOver: recorded, unansweredReplies: replies.filter((_, i) => missed[i]) }
  },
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
    'numbered steps in plain words a shop owner can read, e.g. "Look up their order", not tool names). kind "gap": a ' +
    'general question customers ask that nobody has answered, where one answer fits every customer, like a policy ' +
    'or a fact (content = the question as customers ask it, count = how many asked). To improve a skill the shop ' +
    'already has, kind "skill" with changes = its name. When the right reply depends ' +
    'on the customer\'s own order, payment or delivery ("can you confirm my order?", "where is my parcel?"), ' +
    'it is not a gap: suggest a skill with the steps to handle it.',
  inputSchema: z.object({
    kind: z.enum(['knowledge', 'skill', 'gap']),
    title: z.string().min(3).max(120),
    trigger: z.string().max(500).optional(),
    content: z.string().min(3).max(3000),
    reason: z.string().min(5).max(300).describe('Why, for the owner, e.g. "You answered this for Hannah on Monday"'),
    conversationIds: z.array(z.string().uuid()).max(10),
    count: z.number().int().min(1).optional(),
    changes: z
      .string()
      .max(120)
      .optional()
      .describe(
        'kind "skill" only: the name of a skill the shop already has, to change it (content = all its new steps)',
      ),
  }),
  execute: async (input, context) => {
    const actions = context.requestContext?.get('actions') as Action[] | undefined
    if ((actions?.filter((a) => a.kind === 'suggested').length ?? 0) >= MAX_SUGGESTIONS)
      return { ok: false, error: 'Enough suggestions for this run' }
    if (input.kind === 'skill' && !input.trigger) return { ok: false, error: 'A skill needs a trigger' }
    let playbookId: string | null = null
    if (input.changes) {
      const [skill] = await rows<{ id: string; instructions: string }>(sql`
        select id, instructions from playbooks where lower(name) = lower(${input.changes}) limit 1`)
      if (!skill || input.kind !== 'skill')
        return { ok: false, error: `The shop has no skill named “${input.changes}”` }
      if (skill.instructions.trim() === input.content.trim())
        return { ok: false, error: 'That’s what the skill says already' }
      playbookId = skill.id
    }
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
        playbookId,
      })
    actions?.push({ kind: 'suggested', detail: `${input.kind}: ${input.title}` })
    return { ok: true }
  },
})

/** Tools to study recent chats and suggest skills and knowledge for the owner to approve. */
export const learningTools = {
  answeredQuestions,
  teammateTakeovers,
  unansweredQuestions,
  ordersAfterLongChats,
  alreadyKnown,
  suggest,
}
