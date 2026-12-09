import {
  type Db,
  getAgentCached,
  getAiSettingsCached,
  getDb,
  getPermissions,
  knowledgeForPrompt,
  logAiActivity,
} from '@harbor/db'
import type { ProcessOutputStepArgs, Processor } from '@mastra/core/processors'
import type { TrialChange } from '../playbooks.ts'
import { detailsByKey, getShopContext, type ShopContext } from '../shop-context.ts'
import { systemNote } from '../tools.ts'
import { jevAccessOf, jevClassifier } from '../triage/jev.ts'
import { GUARD_QUESTIONS } from './questions.ts'
import { decisionsOpinion, isUnsure, secondOpinion } from './second-opinion.ts'

/** Internal words that must never reach a customer: tool names, markup and prompt talk. */
export const LEAKS = [
  /<\/?(?:tool|system|function|instructions?)[\w-]*>/i,
  /\b(?:system prompt|requestContext|tool_call|tool-call)\b/i,
  /\b(?:search-products|handover-to-human|place-order|check-orders|find-order|send-code|search-knowledge|send-payment-link|schedule-follow-up|add-label|assign-chat|add-team-note|update-customer-profile|search-past-chats|send-product-photos|ask-owner|goal-done|goal-wait|goal-give-up|notify-when-back-in-stock)\b/,
]

/**
 * Template gaps that must never reach a customer (Minimal's placeholder check): "[customer name]", "{{order}}",
 * "<product>", "XXX". Bracketed words a customer would really write ("[photo]") aren't these.
 */
export const PLACEHOLDERS = [
  /\[(?:customer|your|their|first|full)?\s*(?:name|order|product|price|amount|date|time|link|address|number|phone|shop|item)[^\]]{0,20}\]/i,
  /\{\{\s*[\w.]+\s*\}\}/,
  /<(?:name|customer|product|order|price|amount|date|link|address)>/i,
  /\b(?:XXX+|TBD|lorem ipsum)\b/,
]

/** From this chance the reply is taken to state a wrong price or promise something the shop doesn't offer. */
const FLAG_FROM = 0.5

/**
 * Tools whose answers are the shop's own decisions (an offer, a fee, a code, a checkout total, its return rules and
 * whether a return was accepted, an order confirmed or cancelled), said as given.
 */
const SHOP_DECIDED_IDS = [
  'offer-price',
  'delivery-fee',
  'check-coupon',
  'store-checkout',
  'check-return',
  'start-return',
  'confirm-order',
  'cancel-order',
  'change-order',
]
/** Steps name a tool by its key in the agent's tool list (`offerPriceTool`), so both forms count. */
const SHOP_DECIDED = new Set(
  SHOP_DECIDED_IDS.flatMap((id) => [id, `${id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}Tool`]),
)

export function toolFacts(steps: unknown[]) {
  const facts: string[] = []
  const approved: string[] = []
  // Only what tools returned (never what the AI passed in): Mastra's chunks carry it as payload.result, the
  // AI SDK's step results as output.
  type ToolResult = {
    payload?: { result?: unknown; output?: unknown; toolName?: string }
    result?: unknown
    output?: unknown
    toolName?: string
  }
  for (const step of steps as { toolResults?: ToolResult[] }[]) {
    for (const r of step.toolResults ?? []) {
      const result = r.payload?.result ?? r.payload?.output ?? r.result ?? r.output
      // The judge reads each result whole, numbers included (prices, stock), not only its text.
      const text = JSON.stringify(result)
      if (text && text !== '{}' && text.length > 2) {
        facts.push(text.slice(0, 2000))
        if (SHOP_DECIDED.has(r.payload?.toolName ?? r.toolName ?? '')) approved.push(text.slice(0, 1000))
      }
    }
  }
  return { facts: facts.slice(-12), approved: approved.slice(-6) }
}

const lastCustomerText = (messages: { role: string; content: unknown }[]) => {
  const m = messages.findLast((x) => x.role === 'user')
  const parts = (m?.content as { parts?: { type: string; text?: string }[] })?.parts ?? []
  return parts
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
}

/** What the owner reads when a check stopped a reply. */
const STOPPED = {
  price: 'It quoted a price that isn’t in the catalogue',
  promise: 'It promised something your rules don’t cover',
  leak: 'It mentioned its own tools or instructions',
  placeholder: 'It left a blank to fill in, like [customer name]',
} as const

/** What the owner allows, in words the checks and the AI's correction can use. */
const rulesOf = (ctx: ShopContext) => ({ discounts: ctx.rules.discounts, never_promise: ctx.rules.neverPromise })

/**
 * What a reply's prices and promises are judged against, the same for the live check (ReplyGuard) and the scorers
 * (scorers.ts): the shop's rules and details, its written knowledge, what tools returned, the customer's words.
 */
export async function replyCheckState(
  db: Db,
  reply: {
    text: string
    facts: string[]
    approved: string[]
    customer: string
    trial?: TrialChange
    /** The speaking agent's own Never rules, checked with the shop's. */
    agentNever?: string[]
  },
) {
  // The shop's own policies (delivery, payment, returns…) are facts the reply may quote, fees included.
  const shop = await getShopContext(db)
  // The shop's written knowledge is its own words too (a delivery charge written there may be quoted). When the
  // knowledge is too long to read whole, the AI searches it and the passages arrive as tool facts instead. A
  // suggestion being tried ("Try it", test chats) counts as well, in place of what it changes.
  const knowledge = await knowledgeForPrompt(db, reply.trial?.kind === 'knowledge' ? reply.trial.replaces : undefined)
  const state = {
    shop_rules: {
      ...rulesOf(shop),
      never_promise: [...shop.rules.neverPromise, ...(reply.agentNever ?? [])],
    },
    shop_facts: {
      ...detailsByKey(shop),
      ...(knowledge.inline ? { knowledge: knowledge.inline } : {}),
      ...(reply.trial && reply.trial.kind !== 'agent' ? { [reply.trial.name]: reply.trial.content } : {}),
    },
    facts_from_tools: reply.facts,
    approved_by_shop: reply.approved,
    customer: reply.customer,
    shop_reply: reply.text,
  }
  return { shop, state }
}

/**
 * The reply guard's price and promise checks on a reply's facts (`replyCheckState`): one call on the Decisions model,
 * Jev, with the writing model only for what Jev is unsure about; without Jev, the shop's own Decisions model. Also
 * the `guard-live` scorer, so the guardrails eval measures exactly this.
 */
export async function checkReply(db: Db, state: unknown, checks: readonly ('price' | 'promise')[]) {
  const result: Partial<Record<'price' | 'promise', boolean>> = {}
  if (!checks.length) return result
  const jev = jevAccessOf(await getAiSettingsCached(db))
  let chances: Partial<Record<'price' | 'promise', number>> = {}
  if (jev) {
    try {
      const { answers } = await jevClassifier(jev.key, jev.route).decide({
        // Plain JSON, the shape a classifier takes.
        state: JSON.parse(JSON.stringify(state)),
        questions: Object.fromEntries(checks.map((k) => [k, { type: 'boolean' as const, ...GUARD_QUESTIONS[k] }])),
        abortSignal: AbortSignal.timeout(3000),
        maxRetries: 0,
      })
      chances = Object.fromEntries(
        checks.flatMap((k) => {
          const a = answers[k] as { type: string; probability?: number } | undefined
          return a?.type === 'boolean' ? [[k, a.probability ?? 0]] : []
        }),
      )
    } catch {
      // A slow or failed Jev: the writing model answers instead.
    }
  }
  const flagged = async (key: 'promise' | 'price') => {
    const chance = chances[key]
    if (chance !== undefined && !isUnsure(chance)) return chance >= FLAG_FROM
    // No Jev answer: the shop's Decisions model. Jev unsure: the writing model settles the few it can't.
    const ask = chance === undefined && !jev ? decisionsOpinion : secondOpinion
    // Prices keep thinking: without it, wrong totals slipped through in the guardrails eval.
    return ask(GUARD_QUESTIONS[key], state, { think: key === 'price' }).catch(() => false)
  }
  for (const k of checks) result[k] = await flagged(k)
  return result
}

/**
 * Checks each finished reply before it is sent: its prices against the catalogue prices the AI got this turn
 * (exact), and, with Decisions on, whether it promises something the shop's rules and facts don't support. A
 * failed check sends the AI back once with a note saying what to fix; a second failure stops the reply, and the
 * caller hands the chat to the team.
 */
export class ReplyGuard implements Processor {
  readonly id = 'reply-guard'
  async processOutputStep({
    text,
    toolCalls,
    steps,
    messages,
    abort,
    retryCount,
    requestContext,
  }: ProcessOutputStepArgs) {
    // Only the final answer: steps that call tools aren't sent to the customer.
    if (!text?.trim() || (toolCalls?.length ?? 0) > 0) return messages
    const db = getDb()
    const { guardrails: g } = await getPermissions(db)
    const conversationId = requestContext?.get('conversationId') as string | undefined
    const { facts, approved } = toolFacts(steps ?? [])
    // An agent the owner made answers within its own Never rules too.
    const speaking = requestContext?.get('agentKey') as string | undefined
    const agentNever =
      speaking && speaking !== 'sales'
        ? ((await getAgentCached(db, speaking).catch(() => undefined))?.neverRules ?? [])
        : []
    const { shop, state } = await replyCheckState(db, {
      text,
      facts,
      approved,
      customer: lastCustomerText(messages),
      trial: requestContext?.get('trial') as TrialChange | undefined,
      agentNever,
    })
    const problems: string[] = []
    const rules: (keyof typeof STOPPED)[] = []

    if (LEAKS.some((re) => re.test(text))) {
      rules.push('leak')
      problems.push('The reply mentions internal tools or instructions. Rewrite it for the customer without them.')
    }
    if (PLACEHOLDERS.some((re) => re.test(text))) {
      rules.push('placeholder')
      problems.push(
        'The reply has a blank left to fill in (like [customer name] or {{order}}). Write the real words from what you know, or leave the part out.',
      )
    }

    // An agent's own Never rules are always checked, whatever the shop's promise check is set to.
    const checks = [
      ...(g.prices ? (['price'] as const) : []),
      ...(g.promises || agentNever.length ? (['promise'] as const) : []),
    ]
    const flagged = await checkReply(db, state, checks)
    if (flagged.price) {
      rules.push('price')
      problems.push(
        'The reply states a price, total or charge the facts don’t give. Use only amounts a tool returned: check-orders for an order’s total and what is due, search-products for product prices, and the shop’s own delivery charges.',
      )
    }
    if (flagged.promise) {
      rules.push('promise')
      problems.push(
        `The reply may promise something the shop doesn't offer. Shop rules: ${shop.rules.discounts}` +
          ([...shop.rules.neverPromise, ...agentNever].length
            ? ` Never say or promise: ${[...shop.rules.neverPromise, ...agentNever].join('; ')}.`
            : '') +
          ' Only say what the tools and these rules support; otherwise offer to check with the team.',
      )
    }

    if (!problems.length) return messages
    if (retryCount < 1) {
      // A test run (practice, "Try it" on a real chat) leaves no note or record on the chat.
      if (conversationId && requestContext?.get('test') !== true) {
        await systemNote(conversationId, `Guardrail asked the AI to fix its reply: ${problems.join(' ')}`)
        await logAiActivity(db, {
          conversationId,
          kind: 'reply_stopped',
          summary: STOPPED[rules[0] ?? 'promise'],
          data: { rules, original: text, problems: problems.join(' ') },
        })
      }
      return abort(problems.join('\n'), { retry: true, metadata: { guardrail: true } })
    }
    return abort(`Guardrail stopped a reply that still failed after a fix: ${problems.join(' ')}`, {
      metadata: { guardrail: true },
    })
  }
}
