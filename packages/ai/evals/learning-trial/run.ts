/**
 * "Try it" eval: a made-up chat where the AI couldn't say whether the shop delivers to Pokhara, and a suggestion
 * waiting with the owner's answer. Trying the suggestion replays the chat with that answer in place, in test mode:
 *   - the replay shows the customer's message and what the AI said then;
 *   - the new reply uses the suggested answer (NPR 250);
 *   - nothing is saved: the shop's knowledge is unchanged.
 *
 *   pnpm --filter @omni/ai eval:learning-trial
 */
import {
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  inShop,
  knowledgeSources,
  learnings,
  messages,
  sql,
} from '@omni/db'
import { tryLearning } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Eval Trial' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const [c] = await db
    .insert(conversations)
    .values({ inboxId: inbox.id, contactId: contact.id })
    .returning({ id: conversations.id })
  if (!c) throw new Error('No conversation')
  const at = Date.now() - 30 * 60_000
  const question = 'Do you deliver to Pokhara? How much is delivery there?'
  const oldReply = 'I’m not sure about Pokhara, a teammate will check and let you know.'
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
      content: oldReply,
      status: 'sent',
      createdAt: new Date(at + 60_000),
    },
  ])
  const [item] = await db
    .insert(learnings)
    .values({ kind: 'gap', title: 'Delivery to Pokhara', content: question, reason: 'Eval', conversationIds: [c.id] })
    .returning({ id: learnings.id })
  const knowledgeBefore = (await db.select({ id: knowledgeSources.id }).from(knowledgeSources)).length

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 400)}`}`)
  }
  try {
    console.log('# Try it eval\n')
    const result = await tryLearning(item!.id, {
      title: 'Delivery to Pokhara',
      content: 'Yes, we deliver to Pokhara in 2–3 days. Delivery there costs NPR 250.',
      saveAs: 'knowledge',
    })
    const chat = result.chats[0]
    console.log(`After: ${chat?.after}\n`)
    check(
      'the replay shows the customer and the old reply',
      chat?.customer === question && chat?.before === oldReply,
      JSON.stringify(chat),
    )
    check('the new reply uses the suggested answer', /250/.test(chat?.after ?? ''), chat?.after ?? '')
    const knowledgeAfter = (await db.select({ id: knowledgeSources.id }).from(knowledgeSources)).length
    check('nothing is saved to the shop’s knowledge', knowledgeAfter === knowledgeBefore)
  } finally {
    await db.delete(learnings).where(eq(learnings.id, item!.id))
    await db.delete(conversations).where(eq(conversations.id, c.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
  recordEval('learning-trial', 'try a suggestion', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
