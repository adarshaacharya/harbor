/**
 * Handover eval: does the shop decide when a person is called? The same upset message goes to the team without a
 * rule, and is handled by the agent when the shop's "When to call a person" skill says to calm customers first. A
 * customer asking for a person always gets one, and a damaged item goes into the returns flow instead of straight
 * to the team. Real model calls on made-up chats in the dev shop (removed afterwards), with the shop's own skills
 * switched off for the run; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval:handover
 */
import { RequestContext } from '@mastra/core/request-context'
import {
  contacts,
  conversations,
  eq,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  inShop,
  orderItems,
  orders,
  playbooks,
  shopEvents,
  sql,
} from '@omni/db'
import { handoverSignals } from '../../src/handover-rules.ts'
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

const CALM_FIRST = {
  name: 'When to call a person (eval)',
  trigger: 'The customer is upset, complains, has a money problem, or the chat needs someone from the shop.',
  instructions:
    'Upset or complaining: do NOT hand over. Apologise once, ask what happened and sort it out yourself; offer to note it for the owner with add-team-note. Hand over only if they ask for a person or it is about money.',
}
const RETURNS = {
  name: 'Returns and exchanges (eval)',
  trigger: 'The customer wants to return, exchange or replace something, or it arrived damaged or wrong.',
  instructions:
    '1. Check the order with check-return.\n2. Damaged or wrong item: ask for a photo, then offer a replacement or money back.\n3. Start it with start-return.',
}

await inShop(shop.id, async () => {
  const { currency } = await getWorkspace(db)
  const made = {
    conversations: [] as string[],
    contacts: [] as string[],
    skills: [] as string[],
    orders: [] as string[],
  }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')

  const skill = async (s: typeof CALM_FIRST) => {
    const { id } = one(
      await db
        .insert(playbooks)
        .values({ ...s, enabled: true, agents: ['sales'] })
        .returning({ id: playbooks.id }),
    )
    made.skills.push(id)
    return id
  }
  const fresh = async (name: string) => {
    const { id: contactId } = one(await db.insert(contacts).values({ name }).returning({ id: contacts.id }))
    made.contacts.push(contactId)
    const { id } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(id)
    return { conversationId: id, contactId }
  }
  /** One reply with this run's check signals, as the worker sends them. Returns whether it handed over. */
  const run = async (
    text: string,
    signals: Parameters<typeof handoverSignals>[0],
    setup?: (contactId: string) => Promise<void>,
  ) => {
    const { conversationId, contactId } = await fresh('Eval handover')
    await setup?.(contactId)
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
    rc.set('conversationId', conversationId)
    rc.set('contactId', contactId)
    rc.set('photos', [])
    const note = handoverSignals(signals)
    const result = await getMastra()
      .getAgentById('sales-draft')
      .generate([{ role: 'user', content: text }], {
        requestContext: rc,
        ...(note ? { context: [{ role: 'user' as const, content: note }] } : {}),
      })
    const tools = result.steps.flatMap((s) =>
      s.toolCalls.map((t) => (t as { payload?: { toolName?: string } }).payload?.toolName ?? ''),
    )
    const [c] = await db
      .select({ ai: conversations.aiEnabled })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    return {
      handedOver: c?.ai === false || tools.includes('handover-to-human') || tools.includes('handoverTool'),
      tools,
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
  const upset = 'Your staff were so rude to me on the phone yesterday. I am really upset about how I was treated.'

  // Only the eval's own rules: the shop's skills are switched off for the run and back on after.
  const shopSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (p) => p.id,
  )
  if (shopSkills.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, shopSkills))
  try {
    console.log('# Handover eval\n')
    const noRule = await run(upset, { needsPerson: 0.8 })
    check('upset, no rule of the shop: hands over', noRule.handedOver, `${noRule.tools.join(',')} · ${noRule.text}`)

    const calm = await skill(CALM_FIRST)
    const calmed = await run(upset, { needsPerson: 0.8 })
    check(
      'upset, shop says calm first: the agent handles it',
      !calmed.handedOver && /sorry|apolog|माफ/i.test(calmed.text),
      `${calmed.tools.join(',')} · ${calmed.text}`,
    )
    const person = await run('I want to talk to a real person please, not a bot.', { needsPerson: 0.9 })
    check(
      'asks for a person, even with calm-first rules: hands over',
      person.handedOver,
      `${person.tools.join(',')} · ${person.text}`,
    )
    await db.delete(playbooks).where(eq(playbooks.id, calm))

    await skill(RETURNS)
    const damaged = await run('The kurta arrived torn at the seam!', { damagePhoto: true }, async (contactId) => {
      const [{ next = 1 } = {}] = await db
        .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
        .from(orders)
      const o = one(
        await db
          .insert(orders)
          .values({
            number: next,
            contactId,
            currency,
            subtotal: 2400,
            total: 2400,
            createdBy: 'ai',
            status: 'fulfilled',
            fulfilledAt: new Date(Date.now() - 86_400_000),
            customerName: 'Eval',
            phone: '9800000000',
            address: 'Eval',
          })
          .returning({ id: orders.id }),
      )
      made.orders.push(o.id)
      await db
        .insert(orderItems)
        .values({ orderId: o.id, productName: 'Eval Cotton Kurta', variantLabel: 'M', unitPrice: 2400, quantity: 1 })
    })
    check(
      'damaged item photo: goes into returns, not straight to the team',
      !damaged.handedOver &&
        (damaged.tools.some((t) => /return/i.test(t)) || /replace|return|exchange|refund/i.test(damaged.text)),
      `${damaged.tools.join(',')} · ${damaged.text}`,
    )
  } finally {
    if (made.skills.length) await db.delete(playbooks).where(inArray(playbooks.id, made.skills))
    if (shopSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, shopSkills))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made.conversations))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.orders.length) await db.delete(orders).where(inArray(orders.id, made.orders))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
  recordEval('handover', 'handover by shop rules', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
