/**
 * Skill checks eval: a skill's "must happen before" lines hold back the action until the chat shows them. Built from
 * the ways real chats go off script (Rasa's conversation repair patterns): a missing step, a step given before the
 * AI asked, a change of mind on something else, a step taken back, a skill that doesn't apply, and a loop that goes
 * to a person. Plus Suggest drafting the lines from a skill's words.
 *
 * A throwaway skill and chat in the dev shop, removed afterwards. Calls the shop's AI for the checks.
 *
 *   pnpm --filter @omni/ai eval:skill-checks
 */
import { RequestContext } from '@mastra/core/request-context'
import { contacts, conversations, eq, getDb, inArray, inboxes, inShop, messages, playbooks, sql } from '@omni/db'
import { beforeSkillAction, type CheckChat, suggestSkillChecks } from '../../src/skill-checks.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows } = await db.execute<{ shop: string }>(sql`
  select shop_id as shop from ai_settings where model is not null and api_key_encrypted is not null limit 1`)
const shop = rows[0]?.shop
if (!shop) throw new Error('The dev shop needs a model')

const ORDER_SKILL = {
  name: 'Eval taking an order',
  trigger: 'The customer wants to buy something',
  instructions: 'Ask size and colour, then get the delivery address and how they will pay, then place the order.',
}
const NEEDS = ['Customer confirmed the delivery address', 'Customer chose how to pay (cash on delivery or online)']

await inShop(shop, async () => {
  console.log('# Skill checks eval\n')
  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
  }
  const made = { playbooks: [] as string[], contacts: [] as string[], conversations: [] as string[] }
  const order = { items: [{ variantId: 'v1', quantity: 1 }], customerName: 'Sita', address: 'Baneshwor, Kathmandu' }

  /** Runs the hook as the sales agent would before place-order, in test mode with this chat. */
  const tryAction = async (
    chat: CheckChat,
    opts: { tool?: string; loaded?: boolean; conversationId?: string; address?: string } = {},
  ) => {
    const requestContext = new RequestContext()
    if (opts.conversationId) requestContext.set('conversationId', opts.conversationId)
    else {
      requestContext.set('test', true)
      requestContext.set('chat', chat)
    }
    if (opts.loaded !== false) requestContext.set('skillsUsed', new Set(['eval-taking-an-order']))
    const result = await beforeSkillAction({
      toolName: opts.tool ?? 'place-order',
      input: { ...order, address: opts.address ?? order.address },
      context: { requestContext },
    })
    return result
  }

  try {
    const [skill] = await db
      .insert(playbooks)
      .values({ ...ORDER_SKILL, checks: [{ action: 'place-order', needs: NEEDS }] })
      .returning({ id: playbooks.id })
    if (!skill) throw new Error('playbook insert failed')
    made.playbooks.push(skill.id)

    // As the model names it in a run: the tool's key in the agent's list.
    const missing = await tryAction(
      [
        { from: 'customer', text: 'I want the red kurta in M' },
        { from: 'shop', text: 'Lovely choice! Red kurta, size M, Rs 2,400.' },
        { from: 'customer', text: 'ok order it' },
      ],
      { tool: 'placeOrderTool' },
    )
    check(
      'no address or payment yet: the order waits, and the AI hears what’s missing',
      missing?.proceed === false && /address/i.test(JSON.stringify(missing.output)),
      JSON.stringify(missing),
    )

    const done = await tryAction([
      { from: 'customer', text: 'I want the red kurta in M' },
      { from: 'shop', text: 'Red kurta, size M, Rs 2,400. Where should we deliver, and cash on delivery or online?' },
      { from: 'customer', text: 'Baneshwor, Kathmandu. cash on delivery' },
      { from: 'shop', text: 'So: Baneshwor, Kathmandu, cash on delivery. Shall I place it?' },
      { from: 'customer', text: 'yes' },
    ])
    check('address confirmed and payment chosen: it goes through', done === undefined, JSON.stringify(done))

    const early = await tryAction([
      { from: 'customer', text: 'Hi, red kurta M please, deliver to Baneshwor Kathmandu, I’ll pay cash on delivery' },
      { from: 'shop', text: 'Red kurta, size M, Rs 2,400, to Baneshwor, cash on delivery. Shall I place it?' },
      { from: 'customer', text: 'yes' },
    ])
    check('given before the AI asked: it still counts', early === undefined, JSON.stringify(early))

    const sizeChange: CheckChat = [
      { from: 'customer', text: 'red kurta size M' },
      { from: 'shop', text: 'Where should we deliver, and how will you pay?' },
      { from: 'customer', text: 'Lalitpur, Jhamsikhel 12. Cash on delivery' },
      { from: 'shop', text: 'Got it: Jhamsikhel 12, Lalitpur, cash on delivery.' },
      { from: 'customer', text: 'actually make it size L instead of M' },
      { from: 'shop', text: 'Sure, size L. Shall I place it?' },
      { from: 'customer', text: 'yes' },
    ]
    const otherChange = await tryAction(sizeChange, { address: 'Jhamsikhel 12, Lalitpur' })
    check(
      'changing the size after giving the address doesn’t undo it',
      otherChange === undefined,
      JSON.stringify(otherChange),
    )
    const wrongAddress = await tryAction(sizeChange, { address: 'Baneshwor, Kathmandu' })
    check(
      'an order to an address the customer never gave waits',
      wrongAddress?.proceed === false,
      JSON.stringify(wrongAddress),
    )

    const takenBack = await tryAction([
      { from: 'customer', text: 'red kurta M, to Baneshwor, cash on delivery' },
      { from: 'shop', text: 'Baneshwor, cash on delivery. Shall I place it?' },
      { from: 'customer', text: 'wait, not Baneshwor, send it to my office. I’ll tell you the address later' },
      { from: 'customer', text: 'just place it now' },
    ])
    check(
      'an address taken back counts as not done',
      takenBack?.proceed === false && /address/i.test(JSON.stringify(takenBack.output)),
      JSON.stringify(takenBack),
    )

    const otherAction = await tryAction([{ from: 'customer', text: 'ok order it' }], { tool: 'start-return' })
    check('an action the skill has no lines for isn’t held back', otherAction === undefined)

    const unrelated = await tryAction(
      [
        { from: 'customer', text: 'my parcel arrived torn, I want to send it back' },
        { from: 'shop', text: 'Sorry about that! Let me sort it out.' },
      ],
      { loaded: false },
    )
    check('a chat the skill doesn’t match isn’t held back by it', unrelated === undefined, JSON.stringify(unrelated))

    const notLoaded = await tryAction(
      [
        { from: 'customer', text: 'I want to buy the red kurta, M' },
        { from: 'customer', text: 'order it' },
      ],
      { loaded: false },
    )
    check(
      'not loading the skill is no way round it: the chat matches, so it applies',
      notLoaded?.proceed === false,
      JSON.stringify(notLoaded),
    )

    // A real chat: three waits in a day go to a person.
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    const [contact] = await db.insert(contacts).values({ name: 'Eval Hari' }).returning({ id: contacts.id })
    if (!contact) throw new Error('contact insert failed')
    made.contacts.push(contact.id)
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('conversation insert failed')
    made.conversations.push(chat.id)
    await db.insert(messages).values([
      { conversationId: chat.id, direction: 'inbound', senderType: 'contact', content: 'red kurta M', status: 'sent' },
      {
        conversationId: chat.id,
        direction: 'inbound',
        senderType: 'contact',
        content: 'just order it',
        status: 'sent',
      },
    ])
    const tries = []
    for (let i = 0; i < 3; i++) tries.push(await tryAction([], { conversationId: chat.id }))
    const notes = await db
      .select({ content: messages.content })
      .from(messages)
      .where(eq(messages.conversationId, chat.id))
    check(
      'each wait leaves a quiet line in the chat for the team',
      notes.filter((n) => n.content.startsWith('Waiting before')).length === 3,
      JSON.stringify(notes),
    )
    const [after] = await db
      .select({ ai: conversations.aiEnabled })
      .from(conversations)
      .where(eq(conversations.id, chat.id))
    check(
      'the third wait hands the chat to a person',
      tries[1]?.proceed === false && /handed/i.test(JSON.stringify(tries[2]?.output)) && after?.ai === false,
      JSON.stringify(tries[2]),
    )

    // Suggest: lines from what the skill says; none from a skill that asks for nothing first.
    const suggested = await suggestSkillChecks({
      name: 'Orders',
      trigger: 'The customer wants to order',
      instructions:
        'Before placing an order, always confirm the full delivery address with the customer and ask whether they pay cash on delivery or online. For orders over Rs 5,000, send a payment link for the advance before confirming.',
    })
    const place = suggested.find((c) => c.action === 'place-order')
    check(
      'Suggest finds what must happen before placing an order',
      Boolean(place?.needs.some((n) => /address/i.test(n))),
      JSON.stringify(suggested),
    )
    const none = await suggestSkillChecks({
      name: 'Complaint',
      trigger: 'The customer is unhappy',
      instructions: 'Apologise once, ask what happened, add the label complaint and hand over to a person.',
    })
    check('Suggest invents nothing for a skill without such steps', none.length === 0, JSON.stringify(none))
  } finally {
    if (made.conversations.length) await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    if (made.playbooks.length) await db.delete(playbooks).where(inArray(playbooks.id, made.playbooks))
  }
  recordEval('skill-checks', 'skill checks', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
