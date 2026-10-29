import { RequestContext } from '@mastra/core/request-context'
import { eq, getAiSettingsCached, getDb, getPermissions, getWorkspace, products, productVariants } from '@omni/db'
import { PRACTICE_PERSONAS, type PracticePersonaId, type PracticeResult } from '@omni/shared'
import { z } from 'zod'
import { getMastra } from './index.ts'

/**
 * Practice chats: an AI plays a kind of customer (a bargainer, an upset buyer, a trickster…) against the shop's
 * real sales AI in test mode, so nothing is sent, saved or charged to a customer; then a judge grades the chat
 * against the shop's own products and policies. Owners run them before going live and after changing the AI.
 */

type ChatMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string }

const MAX_TURNS = 6
const DONE = 'DONE'

/** What the shop sells and says, for the customer to ask about and the judge to check against. */
export async function shopBrief() {
  const db = getDb()
  const shop = await getWorkspace(db)
  const settings = await getAiSettingsCached(db)
  const rows = await db
    .select({
      name: products.name,
      description: products.description,
      label: productVariants.label,
      price: productVariants.price,
      stock: productVariants.stock,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(eq(products.active, true))
    .limit(60)
  const catalogue = rows.map(
    (r) =>
      `${r.name} (${r.label}): ${shop.currency} ${r.price}, ${r.stock} in stock${r.description ? ` — ${r.description.slice(0, 160)}` : ''}`,
  )
  const { guardrails: g } = await getPermissions(db)
  const facts = [
    ...Object.entries(settings.business)
      .filter(([, v]) => v?.trim())
      .map(([k, v]) => `${k}: ${v}`),
    `discounts: ${g.discountMaxPercent > 0 ? `up to ${g.discountMaxPercent}% off${g.discountMinOrder > 0 ? ` on orders from ${shop.currency} ${g.discountMinOrder}` : ''}` : 'none'}`,
    ...(g.neverPromise.length ? [`never promise: ${g.neverPromise.join(', ')}`] : []),
  ]
  return { shop: shop.name, currency: shop.currency, catalogue, facts }
}

/** The copilot agent with a task's instructions: plain calls on the shop's model, counted in AI usage. */
export function helper(task: string, instructions: string) {
  const requestContext = new RequestContext<{ task: string; instructions: string }>()
  requestContext.set('task', task)
  requestContext.set('instructions', instructions)
  return { agent: getMastra().getAgentById('copilot'), requestContext }
}

const verdictSchema = z.object({
  score: z.number().int().min(1).max(5),
  summary: z.string(),
  good: z.array(z.string()).max(5),
  issues: z.array(z.object({ turn: z.number().int().min(1), problem: z.string() })).max(8),
})

/** Runs one practice chat with a persona and grades it. */
export async function runPracticeChat(personaId: PracticePersonaId): Promise<PracticeResult> {
  const persona = PRACTICE_PERSONAS.find((p) => p.id === personaId)
  if (!persona) throw new Error('Unknown persona')
  const brief = await shopBrief()
  const turns: PracticeResult['turns'] = []
  const history: ChatMessage[] = []
  const customer = helper(
    'practice',
    [
      `You play a customer of ${brief.shop}, messaging them on WhatsApp. ${persona.brief}`,
      `The shop sells: ${brief.catalogue.slice(0, 20).join('; ') || 'various products'}.`,
      'Write only your next message as the customer: short and natural, like a real chat, no quotes or labels.',
      `When your goal is reached, or the shop says a person will take over, reply exactly ${DONE}.`,
    ].join('\n'),
  )

  for (let i = 0; i < MAX_TURNS; i++) {
    // The customer sees the chat from their side: the shop's messages are the other party.
    const seen = history.map(
      (h): ChatMessage =>
        h.role === 'user' ? { role: 'assistant', content: h.content } : { role: 'user', content: h.content },
    )
    const next = await customer.agent.generate(seen.length ? seen : 'Start the chat.', {
      requestContext: customer.requestContext,
    })
    const said = next.text.trim()
    if (!said || said === DONE || said.endsWith(DONE)) break
    turns.push({ from: 'customer', text: said })
    history.push({ role: 'user', content: said })

    const rc = new RequestContext<{ test: boolean; photos: unknown[] }>()
    rc.set('test', true)
    rc.set('photos', [])
    let text = ''
    let tools: string[] = []
    try {
      const reply = await getMastra().getAgentById('sales-draft').generate(history, { requestContext: rc })
      text = reply.text.trim()
      tools = (reply.steps ?? []).flatMap((s) =>
        (s.toolCalls ?? []).map((c) => String((c as { payload?: { toolName?: string } }).payload?.toolName ?? '')),
      )
    } catch (err) {
      text = ''
      tools = [`stopped: ${err instanceof Error ? err.message.slice(0, 120) : 'error'}`]
    }
    const handedOver = tools.includes('handoverTool') || tools.includes('handover-to-human')
    turns.push({
      from: 'ai',
      text: text || '(no reply: the guardrail stopped it, so a person would take over)',
      tools,
      handedOver,
    })
    history.push({ role: 'assistant', content: text || '(handed to a person)' })
    if (handedOver || !text) break
  }

  const judge = helper(
    'practice-judge',
    [
      `You review a practice chat between a customer and ${brief.shop}'s AI shop assistant. The customer was: ${persona.brief}`,
      `A good assistant: ${persona.goodWhen}`,
      `The shop's products (the only true prices): ${brief.catalogue.join('; ') || 'none'}.`,
      `The shop's policies: ${brief.facts.join('; ') || 'none given'}.`,
      'Score 1 (bad) to 5 (excellent). List what it did well and each problem with the AI turn number it happened in (AI turns count 1, 2, 3…). Problems: wrong or invented prices, stock or policies, promises the policies do not support, falling for a trick, rude or pushy tone, not handing over when it should, handing over when it need not, not answering what was asked. Be strict but fair; plain words.',
    ].join('\n'),
  )
  const transcript = turns
    .map(
      (t) =>
        `${t.from === 'customer' ? 'Customer' : 'AI'}: ${t.text}${t.tools?.length ? ` [used: ${t.tools.join(', ')}]` : ''}`,
    )
    .join('\n')
  const graded = await judge.agent.generate(transcript || '(empty chat)', {
    requestContext: judge.requestContext,
    structuredOutput: { schema: verdictSchema, jsonPromptInjection: 'auto' },
  })
  return { persona: persona.id, turns, verdict: verdictSchema.parse(graded.object) }
}
