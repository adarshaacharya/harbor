import { and, eq, getDb, gte, ilike, messages, ne, playbookRuns, sql } from '@harbor/db'
import { SKILL_CHECK_ACTIONS, type SkillCheck, type SkillCheckAction, skillCheck } from '@harbor/shared'
import type { ToolHookContext } from '@mastra/core/tools'
import { z } from 'zod'
import { helper } from './copilot.ts'
import { judge } from './guardrails/second-opinion.ts'
import { playbookList } from './playbooks.ts'
import { handOver, systemNote } from './tools.ts'

/**
 * A skill's "must happen before" lines, checked in code before the action's tool runs: the owner writes "before
 * placing an order: the customer confirmed the address", and the order isn't placed until the chat shows it. The
 * AI keeps its freedom (customers jump around, give things early, change their mind); only the action waits. The
 * same pattern as Parlant's tool guidelines and Intercom Fin's procedure checks: plain words, enforced at the tool.
 */

/** Blocks of one action in a chat within a day before it goes to a person (a loop, or a customer it can't settle). */
export const SKILL_CHECK_MAX_BLOCKS = 3

/** The model sees a tool by its id, or by its key in the agent's tool list: both map to the action. */
const ACTION_OF: Record<string, SkillCheckAction> = Object.fromEntries(
  (Object.keys(SKILL_CHECK_ACTIONS) as SkillCheckAction[]).flatMap((action) => [
    [action, action],
    [`${action.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}Tool`, action],
  ]),
)

/** Lines of the chat the checks read: the customer and the shop, oldest first. */
export type CheckChat = { from: 'customer' | 'shop'; text: string }[]

/** A test chat (practice, playground) as the checks read it. */
export const checkChat = (history: { role: 'user' | 'assistant'; content: string }[]): CheckChat =>
  history.slice(-30).map((h) => ({ from: h.role === 'user' ? 'customer' : 'shop', text: h.content.slice(0, 400) }))

const WAITING = 'Waiting before'

async function chatOf(conversationId: string): Promise<CheckChat> {
  const rows = await getDb()
    .select({ from: messages.senderType, text: messages.content })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.isPrivate, false),
        ne(messages.senderType, 'system'),
      ),
    )
    .orderBy(messages.createdAt)
    .limit(1000)
  // The last 30 lines: enough to see an address given early in a long chat.
  return rows
    .slice(-30)
    .map((m) => ({ from: m.from === 'contact' ? 'customer' : 'shop', text: m.text.slice(0, 400) }) as const)
}

/** Skills the AI loaded in this chat in the last week (they still apply to an order placed today). */
async function skillsUsedInChat(conversationId: string) {
  const rows = await getDb()
    .select({ id: playbookRuns.playbookId })
    .from(playbookRuns)
    .where(
      and(
        eq(playbookRuns.conversationId, conversationId),
        gte(playbookRuns.createdAt, new Date(Date.now() - 7 * 86_400_000)),
      ),
    )
  return new Set(rows.map((r) => r.id))
}

const applies = (skill: { name: string; trigger: string }, chat: CheckChat) =>
  judge(
    {
      instructions: 'Does this chat match when the shop’s skill applies, `skill.when`?',
      criteria: {
        true: 'What the customer wants or is doing fits `skill.when`.',
        false: 'The chat is about something else.',
      },
    },
    { skill: { name: skill.name, when: skill.trigger }, chat },
    'skill-check',
  ).catch(() => true)

const happened = (need: string, action: SkillCheckAction, input: unknown, chat: CheckChat) =>
  judge(
    {
      instructions: `The shop’s AI is about to ${SKILL_CHECK_ACTIONS[action].toLowerCase()} with \`action.details\`. Has \`need\` happened in \`chat\`, for these details?`,
      criteria: {
        true: 'The chat shows it, in any words or language, including when the customer gave it before being asked; nothing they said later took it back; and it matches `action.details` (the same address, the same way to pay).',
        false:
          'The chat doesn’t show it yet or it is unclear; only the shop assumed it; the customer took it back or changed it and it wasn’t settled again; or `action.details` differ from what the customer said (another address, another way to pay).',
      },
    },
    { need, action: { name: SKILL_CHECK_ACTIONS[action], details: input }, chat },
    'skill-check',
  ).catch(() => true)

type Context = { requestContext?: { get(key: string): unknown; set(key: string, value: unknown): void } }

/**
 * The sales agent's beforeToolCall hook. Remembers skills the AI loads in this run; before a held-back action,
 * every skill in use with lines for it is checked against the chat, and the tool waits until they're done. A skill
 * counts when the AI loaded it in this chat, or when the chat matches its "when" (so not loading it is no way
 * round). A check that can't run lets the action go ahead, as it would without the skill.
 */
export async function beforeSkillAction({ toolName, input, context }: ToolHookContext) {
  const rc = (context as Context | undefined)?.requestContext
  if (!rc) return
  if (toolName === 'skill') {
    const used = (rc.get('skillsUsed') as Set<string> | undefined) ?? new Set<string>()
    used.add(String((input as { name?: unknown } | undefined)?.name ?? '').trim())
    rc.set('skillsUsed', used)
    return
  }
  const action = ACTION_OF[toolName]
  if (!action) return
  const db = getDb()
  const skills = (await playbookList(db)).filter(
    (p) => p.agents.includes('sales') && p.checks.some((c) => c.action === action),
  )
  if (skills.length === 0) return
  const conversationId = rc.get('conversationId') as string | undefined
  // Practice chats and the playground pass their chat in; real chats read it from the table.
  const chat = (rc.get('chat') as CheckChat | undefined) ?? (conversationId ? await chatOf(conversationId) : undefined)
  if (!chat?.length) return
  const usedNow = (rc.get('skillsUsed') as Set<string> | undefined) ?? new Set<string>()
  const usedBefore = conversationId ? await skillsUsedInChat(conversationId) : new Set<string>()

  const results = await Promise.all(
    skills.map(async (skill) => {
      const needs = skill.checks.find((c) => c.action === action)?.needs ?? []
      const loaded = usedNow.has(skill.skill) || usedNow.has(skill.name) || usedBefore.has(skill.id)
      const [inUse, ...done] = await Promise.all([
        loaded || applies(skill, chat),
        ...needs.map((need) => happened(need, action, input, chat)),
      ])
      return { skill, missing: inUse ? needs.filter((_, i) => !done[i]) : [] }
    }),
  )
  const blocked = results.find((r) => r.missing.length > 0)
  if (!blocked) return
  const label = SKILL_CHECK_ACTIONS[action]
  const missing = blocked.missing
  const output = {
    ok: false,
    status: 'not yet',
    note: `Not done yet. The shop’s skill “${blocked.skill.name}” needs this first: ${missing.join('; ')}. Ask the customer for what’s missing (one short question), then try again once they answer.`,
  }
  // Practice and drafts change nothing: the AI just hears it must wait.
  if (rc.get('test') === true || !conversationId) return { proceed: false as const, output }

  await systemNote(conversationId, `${WAITING} “${label}”: ${missing.join('; ')}`)
  const [{ n = 0 } = {}] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.senderType, 'system'),
        ilike(messages.content, `${WAITING} “${label}”%`),
        gte(messages.createdAt, new Date(Date.now() - 86_400_000)),
      ),
    )
  if (n < SKILL_CHECK_MAX_BLOCKS) return { proceed: false as const, output }
  await handOver(
    db,
    conversationId,
    'stuck',
    `Couldn’t ${label.toLowerCase()} after ${SKILL_CHECK_MAX_BLOCKS} tries: still needs ${missing.join('; ')}`,
  )
  return {
    proceed: false as const,
    output: {
      ok: false,
      status: 'handed over',
      note: 'Handed to a teammate. Tell the customer a teammate will help shortly.',
    },
  }
}

const suggestion = z.object({ checks: z.array(skillCheck).max(Object.keys(SKILL_CHECK_ACTIONS).length) })

/**
 * Drafts a skill's "must happen before" lines from its words, for the owner to keep or drop. Only what the skill
 * itself asks for before an action; most skills have none.
 */
export async function suggestSkillChecks(skill: { name: string; trigger: string; instructions: string }) {
  const actions = Object.entries(SKILL_CHECK_ACTIONS)
    .map(([id, label]) => `${id} (${label})`)
    .join(', ')
  const { agent, requestContext } = helper(
    'skill-checks',
    [
      'A shop owner wrote a skill: steps their AI follows in customer chats. Find what the skill says must happen before the AI takes one of these actions:',
      actions,
      'For each such action, list what must have happened first, each as one short line about the chat in plain words, like "Customer confirmed the delivery address" or "Customer chose how to pay".',
      'Only what the skill itself asks for before that action; don’t invent rules. Most skills ask for none: then return no checks. At most 4 lines per action.',
    ].join('\n'),
  )
  const result = await agent.generate(
    JSON.stringify({ name: skill.name, when: skill.trigger, steps: skill.instructions }),
    { requestContext, structuredOutput: { schema: suggestion, jsonPromptInjection: 'auto' } },
  )
  const seen = new Set<string>()
  return (result.object as z.infer<typeof suggestion>).checks
    .map((c): SkillCheck => ({ action: c.action, needs: c.needs.slice(0, 4) }))
    .filter((c) => c.needs.length > 0 && !seen.has(c.action) && seen.add(c.action))
}
