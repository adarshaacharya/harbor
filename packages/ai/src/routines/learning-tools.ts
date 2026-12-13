import { and, eq, getDb, inForceSql, learnings, sql } from '@harbor/db'
import type { RoutineRunItem } from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

type Action = RoutineRunItem['actions'][number]

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await getDb().execute<T & Record<string, unknown>>(query)).rows as T[]

/** At most this many suggestions per run, the biggest first: the owner reviews each one. */
const MAX_SUGGESTIONS = 8

/** How far back each tool looks: a week by default, so patterns across chats show (a run may ask for less). */
const window = z.object({ days: z.number().int().min(1).max(30).default(7) })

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
  description: 'Questions the AI asked the team, with the answers they gave.',
  inputSchema: window,
  execute: async ({ days }) =>
    rows<{ conversation_id: string; question: string; answer: string }>(sql`
      select conversation_id, question, answer from owner_questions
      where status = 'answered' and answered_at > now() - make_interval(days => ${days})
      order by answered_at desc limit 20`),
})

const teammateTakeovers = createTool({
  id: 'teammate-takeovers',
  description:
    'Chats where the AI handed over and a teammate then answered the customer: what was asked and what the teammate said.',
  inputSchema: window,
  execute: async ({ days }) => {
    const chats = await rows<{ conversation_id: string; reason: string }>(sql`
      select distinct on (n.conversation_id) n.conversation_id, n.body as reason from notifications n
      where n.kind = 'handover' and n.created_at > now() - make_interval(days => ${days}) and n.conversation_id is not null
        and exists (select 1 from messages m where m.conversation_id = n.conversation_id and m.sender_type = 'user'
          and not m.is_private and m.created_at > n.created_at)
      order by n.conversation_id, n.created_at desc limit 10`)
    return Promise.all(chats.map(async (c) => ({ ...c, chat: await transcript(c.conversation_id) })))
  },
})

/**
 * What customers asked about most, from the nightly grouping of their chats (the themes on Today), summed over the
 * days asked: the raw material for a content plan (Wassist's weekly top questions). Quotes are already masked.
 */
const customerThemes = createTool({
  id: 'customer-themes',
  description:
    'What customers asked about most over the last days, grouped into themes, with how many chats and a few of ' +
    'their own words. Each night’s themes are listed by day: a theme that comes back day after day matters most.',
  inputSchema: window,
  execute: async ({ days }) =>
    rows<{ day: string; title: string; chats: number; quotes: { text: string; who: string }[] }>(sql`
      select day::text, title, chats, quotes from customer_themes
      where day > current_date - ${days}::int
      order by chats desc, day desc limit 40`),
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
  description: 'Orders the AI placed after a long chat (8+ messages): how the sale went.',
  inputSchema: window,
  execute: async ({ days }) => {
    const chats = await rows<{ conversation_id: string; number: number }>(sql`
      select o.conversation_id, o.number from orders o where o.created_by = 'ai' and o.conversation_id is not null
        and o.created_at > now() - make_interval(days => ${days})
        and (select count(*) from messages m where m.conversation_id = o.conversation_id) >= 8
      order by o.created_at desc limit 5`)
    return Promise.all(chats.map(async (c) => ({ ...c, chat: await transcript(c.conversation_id, 20) })))
  },
})

/** Lost reasons the shop's AI can fix itself; the others (price, stock, delivery, payment) are the owner's call. */
const AI_CAN_FIX = ['ai_mistake', 'not_found', 'slow_or_no_reply']

const lostSales = createTool({
  id: 'lost-sales',
  description:
    'Shoppers who didn’t buy, settled from the shop’s orders: how many for each reason (price, out_of_stock, ' +
    'not_found, delivery, payment_or_trust, slow_or_no_reply, ai_mistake, just_looking, other), and the chats ' +
    'behind the reasons the AI can fix (ai_mistake, not_found, slow_or_no_reply) with a note on each.',
  inputSchema: window,
  execute: async ({ days }) => {
    const byReason = await rows<{ reason: string | null; chats: number }>(sql`
      select lost_reason as reason, count(*)::int as chats from chat_results
      where result = 'lost' and ended_at > now() - make_interval(days => ${days})
      group by lost_reason order by 2 desc`)
    const fixable = await rows<{ conversation_id: string; reason: string; note: string | null }>(sql`
      select distinct on (conversation_id) conversation_id, lost_reason as reason, lost_note as note
      from chat_results
      where result = 'lost' and ended_at > now() - make_interval(days => ${days})
        and lost_reason in (${sql.join(
          AI_CAN_FIX.map((r) => sql`${r}`),
          sql`, `,
        )})
      order by conversation_id, ended_at desc limit 10`)
    return {
      byReason,
      chats: await Promise.all(fixable.map(async (c) => ({ ...c, chat: await transcript(c.conversation_id) }))),
    }
  },
})

const returnsAfterChats = createTool({
  id: 'returns-after-chats',
  description:
    'Items sent back from sales after the AI’s chats, with the customer’s reason and the chat before the sale. A ' +
    'return caused by what the AI said (a wrong size, colour or detail, not as described) means a missing fact or step.',
  inputSchema: window,
  execute: async ({ days }) => {
    const found = await rows<{ conversation_id: string; reason: string; wants: string; items: unknown }>(sql`
      select distinct on (r.conversation_id) r.conversation_id, left(rt.reason, 300) as reason, rt.wants, rt.items
      from returns rt
      join chat_results r on rt.order_id = any(r.order_ids) and r.result = 'sold'
      where rt.state <> 'declined' and rt.created_at > now() - make_interval(days => ${days})
      order by r.conversation_id, rt.created_at desc limit 10`)
    return Promise.all(found.map(async (f) => ({ ...f, chat: await transcript(f.conversation_id, 20) })))
  },
})

const ownerEdits = createTool({
  id: 'owner-edits',
  description:
    'Replies the AI drafted that a teammate changed before sending, or turned down: what the AI wrote and what was ' +
    'sent instead. What the teammate added or fixed is what the AI should have known or done.',
  inputSchema: window,
  execute: async ({ days }) =>
    rows<{ conversation_id: string; customer: string | null; ai_draft: string; sent: string | null }>(sql`
      select a.conversation_id, left(q.content, 300) as customer, left(a.summary, 600) as ai_draft,
        case when a.kind = 'draft_edited' then left(a.data->>'sentText', 600) end as sent
      from ai_activity a left join lateral (select content from messages q where q.conversation_id = a.conversation_id
        and q.direction = 'inbound' and q.created_at <= a.created_at order by q.created_at desc limit 1) q on true
      where a.kind in ('draft_edited', 'draft_rejected') and a.created_at > now() - make_interval(days => ${days})
      order by a.created_at desc limit 20`),
})

const stoppedReplies = createTool({
  id: 'stopped-replies',
  description:
    'Replies the checks stopped before they reached the customer (a price, total or promise the shop’s facts don’t ' +
    'support): what the AI wrote and what was wrong. The same mistake again and again means a missing fact or step.',
  inputSchema: window,
  execute: async ({ days }) =>
    rows<{ conversation_id: string; rules: string; wrote: string; problem: string }>(sql`
      select conversation_id, data->>'rules' as rules, left(data->>'original', 500) as wrote,
        left(data->>'problems', 300) as problem
      from ai_activity where kind = 'reply_stopped' and created_at > now() - make_interval(days => ${days})
      order by created_at desc limit 20`),
})

const lowScoredChats = createTool({
  id: 'low-scored-chats',
  description:
    'Finished chats the quality review scored low (unhappy customer, question left unanswered, a missed sale, wrong ' +
    'information), with what went wrong. Ones the team marked "not a problem" are left out.',
  inputSchema: window,
  execute: async ({ days }) =>
    rows<{ conversation_id: string; score: number | null; summary: string; issues: unknown }>(sql`
      select distinct on (conversation_id) conversation_id, score, left(summary, 400) as summary, issues
      from chat_reviews where flagged and verdict is distinct from 'wrong'
        and created_at > now() - make_interval(days => ${days})
      order by conversation_id, created_at desc limit 15`),
})

const rulesInFull = createTool({
  id: 'rules-in-full',
  description:
    'The full text of the shop’s knowledge and skills, to find where two of them disagree (a delivery charge, a ' +
    'price, a policy, a time) or say the same thing twice.',
  inputSchema: z.object({}),
  execute: async () => ({
    knowledge: await rows<{ title: string; content: string }>(sql`
      select title, left(content, 1500) as content from knowledge_sources where ${inForceSql()} and kind = 'text'
      order by updated_at desc limit 40`),
    skills: await rows<{ name: string; trigger: string; steps: string }>(sql`
      select name, trigger, left(instructions, 1500) as steps from playbooks where ${inForceSql()}
      order by updated_at desc limit 40`),
  }),
})

const approvedLately = createTool({
  id: 'approved-lately',
  description:
    "What the owner approved 1 to 5 weeks ago that hasn't been judged yet, with how often each skill was used since. " +
    "Compare with this week's handovers and unanswered questions to judge whether it helped, then record it with " +
    'report-outcome.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{
      id: string
      kind: string
      title: string
      trigger: string | null
      content: string
      approved: string
      uses: number | null
    }>(sql`
      select l.id, l.kind, l.title, l.trigger, left(l.content, 600) as content, l.decided_at::text as approved,
        (select count(*) from playbook_runs r where r.playbook_id = l.playbook_id and r.created_at > l.decided_at)::int as uses
      from learnings l
      where l.status = 'approved' and l.kind <> 'retire' and l.outcome is null
        and l.decided_at < now() - interval '7 days' and l.decided_at > now() - interval '35 days'
      order by l.decided_at limit 10`),
})

const aiAnswered = createTool({
  id: 'ai-answered',
  description:
    'Customer questions the AI answered itself, with its reply: to see whether something approved is working (the ' +
    'same kind of question now answered well).',
  inputSchema: window,
  execute: async ({ days }) =>
    rows<{ conversation_id: string; customer: string; ai: string }>(sql`
      select a.conversation_id, left(q.content, 200) as customer, left(a.content, 300) as ai
      from messages a join lateral (select content from messages q where q.conversation_id = a.conversation_id
        and q.direction = 'inbound' and q.created_at < a.created_at order by q.created_at desc limit 1) q on true
      where a.sender_type = 'ai' and not a.is_private and a.created_at > now() - make_interval(days => ${days})
      order by a.created_at desc limit 40`),
})

const reportOutcome = createTool({
  id: 'report-outcome',
  description:
    'Record whether something the owner approved helped: helped = the same kind of question was answered by the AI ' +
    'since (or the skill was used and those chats went well); not yet = it was still handed over or left unanswered. ' +
    "If that kind of question didn't come up, record nothing: it is checked again next week. " +
    'note = one plain line for the owner, e.g. "4 asked about Pokhara this week; the AI answered all of them".',
  inputSchema: z.object({
    learningId: z.string().uuid(),
    helped: z.boolean(),
    note: z.string().min(5).max(200),
  }),
  execute: async ({ learningId, helped, note }, context) => {
    const done = await getDb()
      .update(learnings)
      .set({ outcome: helped ? 'helped' : 'not_yet', outcomeNote: note, outcomeAt: new Date() })
      .where(and(eq(learnings.id, learningId), eq(learnings.status, 'approved')))
      .returning({ id: learnings.id })
    if (!done.length) return { ok: false, error: 'No approved suggestion with that id' }
    const actions = context.requestContext?.get('actions') as Action[] | undefined
    actions?.push({ kind: 'outcome', detail: `${helped ? 'helped' : 'not yet'}: ${note}` })
    return { ok: true }
  },
})

const aiSkillUse = createTool({
  id: 'ai-skill-use',
  description:
    'Skills the AI learned (approved by the owner), with when each was added, how often it was used in the last ' +
    '60 days and when last. One unused for 60 days, or one that says the same as another skill, is worth turning off.',
  inputSchema: z.object({}),
  execute: async () =>
    rows<{
      name: string
      trigger: string
      steps: string
      added: string
      uses_60_days: number
      last_used: string | null
    }>(sql`
      select p.name, p.trigger, left(p.instructions, 600) as steps, p.created_at::text as added,
        (select count(*) from playbook_runs r where r.playbook_id = p.id and r.created_at > now() - interval '60 days')::int as uses_60_days,
        (select max(r.created_at)::text from playbook_runs r where r.playbook_id = p.id) as last_used
      from playbooks p where p.enabled and p.source = 'ai' order by p.created_at limit 40`),
})

const runTests = createTool({
  id: 'run-test-chats',
  description:
    "Reruns the shop's saved test chats against the AI as it is now and saves the results: which still do what " +
    'they should, and which got worse since last time (was passing, now failing), with the reply.',
  inputSchema: z.object({}),
  execute: async () => {
    const { runTestChats } = await import('../test-chats.ts')
    const run = await runTestChats('weekly')
    return {
      total: run.total,
      passed: run.passed,
      failing: run.results
        .filter((r) => !r.passed)
        .map((r) => ({ test: r.name, gotWorse: r.was === true, reply: r.reply.slice(0, 300) })),
    }
  },
})

const alreadyKnown = createTool({
  id: 'already-known',
  description: 'What the AI already knows and does: knowledge titles, playbooks, and suggestions waiting for review.',
  inputSchema: z.object({}),
  execute: async () => ({
    knowledge: (await rows<{ title: string }>(sql`select title from knowledge_sources where ${inForceSql()}`)).map(
      (r) => r.title,
    ),
    playbooks: await rows<{ name: string; trigger: string }>(
      sql`select name, trigger from playbooks where ${inForceSql()}`,
    ),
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
    'or a fact (content = the question as customers ask it). To improve a skill or fix a piece of knowledge the shop ' +
    'already has (wrong, missing something, or disagreeing with another), kind "skill" or "knowledge" with changes = ' +
    'its name and content = all its new text. To turn off a skill the AI learned that is unused or a copy of another, ' +
    'kind "retire" with changes = its name and content = why, in one line. When the right reply depends ' +
    'on the customer\'s own order, payment or delivery ("can you confirm my order?", "where is my parcel?"), ' +
    'it is not a gap: suggest a skill with the steps to handle it.',
  inputSchema: z.object({
    kind: z.enum(['knowledge', 'skill', 'gap', 'retire']),
    title: z.string().min(3).max(120),
    trigger: z.string().max(500).optional(),
    content: z.string().min(3).max(3000),
    reason: z.string().min(5).max(300).describe('Why, for the owner, e.g. "You answered this for Hannah on Monday"'),
    conversationIds: z.array(z.string().uuid()).max(10),
    count: z.number().int().min(1).optional().describe('How many chats this would have helped; ranks it for the owner'),
    changes: z
      .string()
      .max(120)
      .optional()
      .describe(
        'The name of a skill (kind "skill" or "retire") or knowledge (kind "knowledge") the shop already has, to change or turn it off',
      ),
  }),
  execute: async (input, context) => {
    const actions = context.requestContext?.get('actions') as Action[] | undefined
    if ((actions?.filter((a) => a.kind === 'suggested').length ?? 0) >= MAX_SUGGESTIONS)
      return { ok: false, error: 'Enough suggestions for this run' }
    if (input.kind === 'skill' && !input.trigger) return { ok: false, error: 'A skill needs a trigger' }
    let playbookId: string | null = null
    let knowledgeSourceId: string | null = null
    if (input.kind === 'retire' && !input.changes) return { ok: false, error: 'Name the skill to turn off' }
    if (input.changes) {
      if (input.kind === 'gap') return { ok: false, error: 'Only a skill or knowledge can be changed' }
      const [existing] =
        input.kind === 'skill' || input.kind === 'retire'
          ? await rows<{ id: string; text: string }>(sql`
              select id, instructions as text from playbooks where lower(name) = lower(${input.changes}) limit 1`)
          : await rows<{ id: string; text: string }>(sql`
              select id, content as text from knowledge_sources
              where kind = 'text' and lower(title) = lower(${input.changes}) limit 1`)
      if (!existing) return { ok: false, error: `The shop has no ${input.kind} named “${input.changes}”` }
      if (input.kind !== 'retire' && existing.text.trim() === input.content.trim())
        return { ok: false, error: 'That’s what it says already' }
      if (input.kind === 'skill' || input.kind === 'retire') playbookId = existing.id
      else knowledgeSourceId = existing.id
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
        count: input.count ?? Math.max(1, input.conversationIds.length),
        playbookId,
        knowledgeSourceId,
      })
    actions?.push({ kind: 'suggested', detail: `${input.kind}: ${input.title}` })
    return { ok: true }
  },
})

/** Tools to study recent chats and suggest skills and knowledge for the owner to approve. */
export const learningTools = {
  answeredQuestions,
  customerThemes,
  teammateTakeovers,
  unansweredQuestions,
  ownerEdits,
  stoppedReplies,
  lowScoredChats,
  ordersAfterLongChats,
  lostSales,
  returnsAfterChats,
  rulesInFull,
  approvedLately,
  aiAnswered,
  runTests,
  reportOutcome,
  aiSkillUse,
  alreadyKnown,
  suggest,
}
