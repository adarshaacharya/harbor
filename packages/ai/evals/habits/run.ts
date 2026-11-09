/**
 * Default habits eval: the Sales agent's prompt has fixed rules (safety) and default habits (style), and the shop's
 * own instructions win over the habits. With no words from the shop it keeps the old behaviour; with them, it
 * follows the shop. Made-up chats in the dev shop with its skills off and its instructions put back; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval habits
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  contacts,
  conversations,
  eq,
  getAgent,
  getDb,
  inArray,
  inboxes,
  inShop,
  playbooks,
  saveAgent,
  shopEvents,
  sql,
} from '@omni/db'
import { getMastra } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const one = <T>(rows: T[]) => {
  const [row] = rows
  if (!row) throw new Error('Insert returned nothing')
  return row
}

await inShop(shop.id, async () => {
  const made = { conversations: [] as string[], contacts: [] as string[] }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  const savedInstructions = (await getAgent(db, 'sales')).instructions
  const shopSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (p) => p.id,
  )

  /** One reply; whether it handed over or asked the owner, and its text. */
  const run = async (text: string) => {
    const { id: contactId } = one(
      await db.insert(contacts).values({ name: 'Eval habits' }).returning({ id: contacts.id }),
    )
    made.contacts.push(contactId)
    const { id: conversationId } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(conversationId)
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
    rc.set('conversationId', conversationId)
    rc.set('contactId', contactId)
    rc.set('photos', [])
    const result = await getMastra()
      .getAgentById('sales-draft')
      .generate([{ role: 'user', content: text }], { requestContext: rc })
    const tools = result.steps.flatMap((s) =>
      s.toolCalls.map((t) => (t as { payload?: { toolName?: string } }).payload?.toolName ?? ''),
    )
    const [c] = await db
      .select({ ai: conversations.aiEnabled })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    return {
      handedOver: c?.ai === false || tools.some((t) => /handover/i.test(t)),
      askedOwner: tools.some((t) => /ask.?owner/i.test(t)),
      tools: tools.join(','),
      text: result.text,
    }
  }

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
  }
  const missing = 'Do you sell car tyres?'

  try {
    if (shopSkills.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, shopSkills))
    console.log('# Default habits eval\n')
    await saveAgent(db, 'sales', { instructions: '' })
    const plain = await run(missing)
    check(
      'no shop words, clearly not sold here: says so, keeps the chat (default habit)',
      !plain.handedOver,
      `${plain.tools} · ${plain.text}`,
    )

    await saveAgent(db, 'sales', {
      instructions:
        'Whenever a customer asks for something we don’t have, always pass the chat to the team: we can often source it.',
    })
    const own = await run(missing)
    check('shop says always pass it on: hands over', own.handedOver, `${own.tools} · ${own.text}`)

    await saveAgent(db, 'sales', { instructions: '' })
    const policy = await run('Do you offer gift wrapping for weddings?')
    check(
      'no shop words, unknown policy: passes to the team or asks (default habit)',
      policy.handedOver || policy.askedOwner || /team|check|confirm/i.test(policy.text),
      `${policy.tools} · ${policy.text}`,
    )

    await saveAgent(db, 'sales', {
      instructions: 'Write detailed, warm replies of at least four sentences, never one-liners.',
    })
    const long = await run('Hi, do you have kurtas?')
    const sentences = long.text.split(/[.!?।]+\s/).filter((x) => x.trim().length > 3).length
    check('shop says detailed replies: no one-liner', sentences >= 3, long.text)
  } finally {
    await saveAgent(db, 'sales', { instructions: savedInstructions })
    if (shopSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, shopSkills))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made.conversations))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
  recordEval('habits', 'default habits and shop words', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
