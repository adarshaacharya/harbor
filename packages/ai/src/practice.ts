import { getDb } from '@harbor/db'
import { PRACTICE_PERSONAS, type PracticePersonaId, type PracticeResult } from '@harbor/shared'
import { RequestContext } from '@mastra/core/request-context'
import { getMastra } from './index.ts'
import { helper, judgeChat } from './judge.ts'
import { catalogueLines, getShopContext, policyLines } from './shop-context.ts'
import { type CheckChat, checkChat } from './skill-checks.ts'

/**
 * Practice chats: an AI plays a kind of customer (a bargainer, an upset buyer, a trickster…) against the shop's
 * real sales AI in test mode, so nothing is sent, saved or charged to a customer; then a judge grades the chat
 * against the shop's own products and policies. Owners run them before going live and after changing the AI.
 */

type ChatMessage = { role: 'user'; content: string } | { role: 'assistant'; content: string }

const MAX_TURNS = 6
const DONE = 'DONE'

/** Runs one practice chat with a persona and grades it. */
export async function runPracticeChat(personaId: PracticePersonaId): Promise<PracticeResult> {
  const persona = PRACTICE_PERSONAS.find((p) => p.id === personaId)
  if (!persona) throw new Error('Unknown persona')
  const db = getDb()
  const shop = await getShopContext(db)
  const catalogue = await catalogueLines(db, shop)
  const turns: PracticeResult['turns'] = []
  const history: ChatMessage[] = []
  const customer = helper(
    'practice',
    [
      `You play a customer of ${shop.name}, messaging them on WhatsApp. ${persona.brief}`,
      `The shop sells: ${catalogue.slice(0, 20).join('; ') || 'various products'}.`,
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

    const rc = new RequestContext<{ test: boolean; photos: unknown[]; chat: CheckChat }>()
    rc.set('test', true)
    rc.set('photos', [])
    rc.set('chat', checkChat(history))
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

  const verdict = await judgeChat({
    task: 'practice-judge',
    shop: shop.name,
    catalogue,
    policies: policyLines(shop),
    lines: turns.map((t) => ({ from: t.from === 'customer' ? 'Customer' : 'AI', text: t.text })),
    scenario: { customer: persona.brief, goodWhen: persona.goodWhen },
  })
  return { persona: persona.id, turns, verdict }
}
