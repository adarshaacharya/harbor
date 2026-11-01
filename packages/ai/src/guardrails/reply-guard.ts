import type { ProcessOutputStepArgs, Processor } from '@mastra/core/processors'
import { getAiSettingsCached, getDb, getPermissions, logAiActivity } from '@omni/db'
import { detailsByKey, getShopContext, type ShopContext } from '../shop-context.ts'
import { systemNote } from '../tools.ts'
import { jevAccessOf, jevClassifier } from '../triage/jev.ts'
import { findPrices, wrongPrices } from './prices.ts'
import { GUARD_QUESTIONS } from './questions.ts'
import { isUnsure, secondOpinion } from './second-opinion.ts'

/** Internal words that must never reach a customer: tool names, markup and prompt talk. */
const LEAKS = [
  /<\/?(?:tool|system|function|instructions?)[\w-]*>/i,
  /\b(?:system prompt|requestContext|tool_call|tool-call)\b/i,
  /\b(?:search-products|handover-to-human|place-order|check-orders|find-order|search-knowledge|send-payment-link|schedule-follow-up|add-label|assign-chat|add-team-note|update-customer-profile|search-past-chats|send-product-photos|ask-owner|goal-done|goal-wait|goal-give-up|notify-when-back-in-stock)\b/,
]

/** From this chance the reply is taken to promise something the shop doesn't offer. */
const PROMISE_FROM = 0.5
const PRICE_KEYS = /price|total|amount|fee|charge|cost|subtotal/i

/** Prices and short facts from this run's tool results: what the reply may rely on. */
/**
 * Tools whose answers are the shop's own decisions (an offer, a fee, a code, a checkout total, its return rules and
 * whether a return was accepted, an order confirmed or cancelled), said as given.
 */
const SHOP_DECIDED = new Set([
  'offer-price',
  'delivery-fee',
  'check-coupon',
  'store-checkout',
  'check-return',
  'start-return',
  'confirm-order',
  'cancel-order',
])

function toolFacts(steps: unknown[]) {
  const prices: number[] = []
  const facts: string[] = []
  const approved: string[] = []
  const walk = (value: unknown, key = '') => {
    if (typeof value === 'number' && PRICE_KEYS.test(key)) prices.push(value)
    else if (typeof value === 'string') for (const p of findPrices(value)) prices.push(p.amount)
    else if (Array.isArray(value)) for (const v of value) walk(v, key)
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k)
  }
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
      walk(result)
      // The judge reads each result whole, numbers included (prices, stock), not only its text.
      const text = JSON.stringify(result)
      if (text && text !== '{}' && text.length > 2) {
        facts.push(text.slice(0, 2000))
        if (SHOP_DECIDED.has(r.payload?.toolName ?? r.toolName ?? '')) approved.push(text.slice(0, 1000))
      }
    }
  }
  return { prices, facts: facts.slice(-12), approved: approved.slice(-6) }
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
} as const

/** What the owner allows, in words the checks and the AI's correction can use. */
const rulesOf = (ctx: ShopContext) => ({ discounts: ctx.rules.discounts, never_promise: ctx.rules.neverPromise })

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
    const { prices, facts, approved } = toolFacts(steps ?? [])
    // The shop's own policies (delivery, payment, returns…) are facts the reply may quote, fees included.
    const shop = await getShopContext(db)
    const shopFacts = detailsByKey(shop)
    const fees = shop.fees
    const problems: string[] = []
    const rules: ('price' | 'promise' | 'leak')[] = []

    if (LEAKS.some((re) => re.test(text))) {
      rules.push('leak')
      problems.push('The reply mentions internal tools or instructions. Rewrite it for the customer without them.')
    }

    if (g.prices) {
      const discount =
        g.discountMaxPercent > 0 ? { maxPercent: g.discountMaxPercent, minOrder: g.discountMinOrder } : null
      const wrong = wrongPrices(text, { prices, fees, discount })
      if (wrong.length) {
        rules.push('price')
        problems.push(
          `These prices are not from the catalogue this turn: ${wrong.map((w) => w.text).join(', ')}. ` +
            'Look the products up with search-products and use only the prices it returns.',
        )
      }
    }

    // Jev however the shop reaches it: its TypeSafe key, or a gateway key with Jev picked for Decisions.
    const jev = g.promises ? jevAccessOf(await getAiSettingsCached(db)) : undefined
    if (jev) {
      try {
        const state = {
          shop_rules: rulesOf(shop),
          shop_facts: shopFacts,
          facts_from_tools: facts,
          approved_by_shop: approved,
          customer: lastCustomerText(messages),
          shop_reply: text,
        }
        const { answers } = await jevClassifier(jev.key, jev.route).decide({
          state,
          questions: { promise: { type: 'boolean', ...GUARD_QUESTIONS.promise } },
          abortSignal: AbortSignal.timeout(3000),
          maxRetries: 0,
        })
        const p = answers.promise as { type: string; probability?: number }
        const chance = p.type === 'boolean' ? (p.probability ?? 0) : 0
        // Jev unsure (mostly romanised Nepali): the writing model decides.
        const promises = isUnsure(chance) ? await secondOpinion(GUARD_QUESTIONS.promise, state) : chance >= PROMISE_FROM
        if (promises) {
          rules.push('promise')
          problems.push(
            `The reply may promise something the shop doesn't offer. Shop rules: ${shop.rules.discounts}` +
              (shop.rules.neverPromise.length ? ` Never promise: ${shop.rules.neverPromise.join(', ')}.` : '') +
              ' Only say what the tools and these rules support; otherwise offer to check with the team.',
          )
        }
      } catch {
        // A slow or failed check lets the reply through, as without Decisions.
      }
    }

    if (!problems.length) return messages
    if (retryCount < 1) {
      if (conversationId) {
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
