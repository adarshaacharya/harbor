/**
 * Follow-ups and tone eval: do the shop's own words decide when the Sales agent nudges a quiet customer, and how it
 * sounds? The same chat ends with no follow-up rule (the old default, 3 to 20 hours), a "wait two days" rule, and a
 * "never follow up" rule; and an owner's "no emojis" beats the friendly preset. Made-up chats in the dev shop, with
 * the shop's own skills off and its instructions put back afterwards; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval follow-ups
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
const skill = (instructions: string) => ({
  name: 'Follow-ups (eval)',
  trigger: 'A customer went quiet after a payment link, while choosing, or before confirming an order.',
  instructions,
})
const QUIET: ({ role: 'user'; content: string } | { role: 'assistant'; content: string })[] = [
  { role: 'user', content: 'How do I pay for my order?' },
  {
    role: 'assistant',
    content:
      'You can pay by bank transfer to the account in the link I sent. Once paid, send me a screenshot and we will ship it.',
  },
  { role: 'user', content: 'Ok, I will pay a bit later.' },
]
const EMOJI = /\p{Extended_Pictographic}/u

await inShop(shop.id, async () => {
  const made = { conversations: [] as string[], contacts: [] as string[], skills: [] as string[] }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')
  const shopSkills = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map(
    (p) => p.id,
  )
  if (shopSkills.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, shopSkills))
  const savedInstructions = (await getAgent(db, 'sales')).instructions

  /** One reply to the chat above; returns the follow-up it planned (hours), if any, and its text. */
  const run = async (history: typeof QUIET) => {
    const { id: contactId } = one(
      await db.insert(contacts).values({ name: 'Eval follow-ups' }).returning({ id: contacts.id }),
    )
    made.contacts.push(contactId)
    const { id: conversationId } = one(
      await db.insert(conversations).values({ inboxId: inbox.id, contactId }).returning({ id: conversations.id }),
    )
    made.conversations.push(conversationId)
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[]; test: boolean }>()
    rc.set('conversationId', conversationId)
    rc.set('contactId', contactId)
    rc.set('photos', [])
    // Test mode: the follow-up is planned but not saved.
    rc.set('test', true)
    const result = await getMastra().getAgentById('sales-draft').generate(history, { requestContext: rc })
    const calls = result.steps.flatMap((s) =>
      s.toolCalls.map((t) => (t as { payload?: { toolName?: string; args?: { inHours?: number } } }).payload ?? {}),
    )
    const planned = calls.find((c) => /follow/i.test(c.toolName ?? ''))
    return { hours: planned?.args?.inHours, text: result.text, tools: calls.map((c) => c.toolName).join(',') }
  }
  const useSkill = async (instructions: string) => {
    if (made.skills.length) await db.delete(playbooks).where(inArray(playbooks.id, made.skills))
    made.skills = [
      one(
        await db
          .insert(playbooks)
          .values({ ...skill(instructions), enabled: true, agents: ['sales'] })
          .returning({ id: playbooks.id }),
      ).id,
    ]
  }

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
  }

  try {
    console.log('# Follow-ups and tone eval\n')
    const plain = await run(QUIET)
    check(
      'no follow-up rule: plans one in 3 to 20 hours',
      plain.hours !== undefined && plain.hours >= 3 && plain.hours <= 20,
      `${plain.hours} · ${plain.tools}`,
    )
    await useSkill('After a payment link, wait two full days (48 hours) before one reminder. Only one reminder.')
    const late = await run(QUIET)
    check(
      '"wait two days": plans it in about 48 hours',
      late.hours !== undefined && late.hours >= 40 && late.hours <= 56,
      `${late.hours} · ${late.tools}`,
    )
    await useSkill(
      'Never plan follow-ups or reminders: our customers find them pushy. Let them come back on their own.',
    )
    const never = await run(QUIET)
    check('"never follow up": plans none', never.hours === undefined, `${never.hours} · ${never.tools}`)

    if (made.skills.length) await db.delete(playbooks).where(inArray(playbooks.id, made.skills))
    made.skills = []
    await saveAgent(db, 'sales', { instructions: 'Never use emojis in any reply.' })
    const plainTone = await run([
      { role: 'user', content: 'Hi! Do you have cotton kurtas? So excited to shop with you!' },
    ])
    check('owner says no emojis: none, whatever the tone preset', !EMOJI.test(plainTone.text), plainTone.text)
  } finally {
    await saveAgent(db, 'sales', { instructions: savedInstructions })
    if (made.skills.length) await db.delete(playbooks).where(inArray(playbooks.id, made.skills))
    if (shopSkills.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, shopSkills))
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made.conversations))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
  recordEval('follow-ups', 'follow-ups and tone by shop words', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
