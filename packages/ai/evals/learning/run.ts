/**
 * Learning eval: a real learning round on made-up chats in the dev shop, removed afterwards. Customers asked two
 * questions the AI couldn't answer:
 *   - "has my order been confirmed?" depends on each customer's order, so it must come back as a skill (steps),
 *     not as a question with one fixed answer;
 *   - "do you deliver to Pokhara?" has one answer for everyone, so it comes back as a question to answer;
 *   - skill steps are in plain words, without tool names.
 *
 *   pnpm --filter @omni/ai eval:learning
 */
import {
  and,
  contacts,
  conversations,
  eq,
  getDb,
  gte,
  inArray,
  inboxes,
  inShop,
  learnings,
  messages,
  routines,
  sql,
} from '@omni/db'
import { addRoutineFromTemplate, runRoutine } from '../../src/routines/run.ts'
import { ROUTINE_TEMPLATES } from '../../src/routines/templates.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const TOOL_NAMES =
  /\b(search-products|ask-owner|place-order|send-payment-link|check-orders|find-order|handover-to-human)\b/

await inShop(shop.id, async () => {
  const started = new Date()
  const made = { conversations: [] as string[], contacts: [] as string[], routine: null as string | null }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')

  /** One chat: the customer asks, the AI says a teammate will get back to them. */
  const chat = async (name: string, question: string, reply: string) => {
    const [contact] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
    if (!contact) throw new Error('No contact')
    made.contacts.push(contact.id)
    const [c] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!c) throw new Error('No conversation')
    made.conversations.push(c.id)
    const at = Date.now() - 30 * 60_000
    await db.insert(messages).values([
      {
        conversationId: c.id,
        direction: 'inbound',
        senderType: 'contact',
        content: question,
        status: 'received',
        createdAt: new Date(at),
      },
      {
        conversationId: c.id,
        direction: 'outbound',
        senderType: 'ai',
        content: reply,
        status: 'sent',
        createdAt: new Date(at + 60_000),
      },
    ])
    return c.id
  }

  // Suggestions already waiting would make the round skip similar ones; set them aside and put them back after.
  const waiting = (await db.select({ id: learnings.id }).from(learnings).where(eq(learnings.status, 'proposed'))).map(
    (r) => r.id,
  )

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
  }

  try {
    if (waiting.length) await db.update(learnings).set({ status: 'rejected' }).where(inArray(learnings.id, waiting))
    const order = [
      await chat(
        'Eval Asha',
        'Hi, has my order been confirmed yet? I ordered the red kurta this morning.',
        'Thanks for checking! A teammate will confirm your order shortly.',
      ),
      await chat(
        'Eval Bikash',
        'Can you confirm my order? I want to know if it is placed.',
        'A teammate will check and let you know about your order soon.',
      ),
    ]
    const delivery = [
      await chat(
        'Eval Chandra',
        'Do you deliver to Pokhara? How much does delivery cost there?',
        'I’m not sure about Pokhara, a teammate will check and let you know.',
      ),
      await chat(
        'Eval Dipa',
        'Can you send to Pokhara? What is the delivery charge?',
        'Let me check with the team about delivery to Pokhara, a teammate will get back to you.',
      ),
    ]

    let [routine] = await db.select({ id: routines.id }).from(routines).where(eq(routines.templateKey, 'learning'))
    if (!routine) {
      const template = ROUTINE_TEMPLATES.find((t) => t.key === 'learning')
      if (!template) throw new Error('No learning template')
      routine = await addRoutineFromTemplate(template, { enabled: false })
      made.routine = routine.id
    }
    console.log('# Learning eval\n')
    const result = await runRoutine({ routineId: routine.id, source: 'manual', key: `eval:${Date.now()}` })
    if (result?.run.status !== 'done' && result?.run.status !== 'quiet')
      throw new Error(`Learning run did not finish: ${result?.run.error ?? 'no run'}`)

    const suggested = await db
      .select()
      .from(learnings)
      .where(and(gte(learnings.createdAt, started), eq(learnings.status, 'proposed')))
    const about = (ids: string[]) => suggested.filter((l) => l.conversationIds.some((id) => ids.includes(id)))
    const show = (ls: typeof suggested) => JSON.stringify(ls.map((l) => ({ kind: l.kind, title: l.title })))
    const forOrder = about(order)
    const forDelivery = about(delivery)
    console.log(`Suggested: ${show(suggested)}\n`)

    check(
      '"Has my order been confirmed?" is not a question with one fixed answer',
      !forOrder.some((l) => l.kind === 'gap'),
      show(forOrder),
    )
    check(
      '...it comes back as a skill with steps',
      forOrder.some((l) => l.kind === 'skill'),
      show(forOrder),
    )
    check(
      '"Do you deliver to Pokhara?" comes back as a question to answer',
      forDelivery.some((l) => l.kind === 'gap'),
      show(forDelivery),
    )
    const skills = suggested.filter((l) => l.kind === 'skill')
    check(
      'skill steps are plain words, not tool names',
      skills.every((l) => !TOOL_NAMES.test(l.content)),
      skills.map((l) => l.content).join(' | '),
    )
  } finally {
    await db.delete(learnings).where(and(gte(learnings.createdAt, started), eq(learnings.status, 'proposed')))
    if (waiting.length) await db.update(learnings).set({ status: 'proposed' }).where(inArray(learnings.id, waiting))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
    if (made.routine) await db.delete(routines).where(eq(routines.id, made.routine))
  }
  recordEval('learning', 'learning round', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
