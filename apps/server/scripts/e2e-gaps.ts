/**
 * For the browser test of questions the AI couldn't answer, on the dev shop only: two made-up customers' chats in
 * which the AI couldn't answer the same question in other words (`seed <run>`, through the same `noteGap` its handover
 * and ask-owner tools use), or removes them and the question again (`clean <run>`).
 *
 *   npx tsx --env-file=../../.env scripts/e2e-gaps.ts seed <run>
 */
import { contacts, conversations, getDb, inboxes, inShop, learnings, noteGap, sql } from '@harbor/db'

const [action, run] = process.argv.slice(2)
if (!run || !/^\d+$/.test(run)) throw new Error('Use: seed <run> | clean <run>')
const db = getDb()
const { rows } = await db.execute<{ shop_id: string }>(sql`
  select m.organization_id as shop_id from members m join users u on u.id = m.user_id
  where u.email = 'e2e-owner@harbor.test' limit 1`)
const shopId = rows[0]?.shop_id
if (!shopId) throw new Error('Run the browser test setup first')
const name = `E2E gap ${run}`

await inShop(shopId, async () => {
  if (action === 'seed') {
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('The dev shop needs an inbox')
    for (const question of [`Do you deliver to Gaptown ${run}?`, `Can you deliver to Gaptown ${run}?`]) {
      const [contact] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
      if (!contact) throw new Error('No contact')
      const [chat] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: contact.id })
        .returning({ id: conversations.id })
      if (!chat) throw new Error('No chat')
      await noteGap(db, { conversationId: chat.id, question })
    }
    console.log('{}')
  } else if (action === 'clean') {
    await db.delete(learnings).where(sql`${learnings.kind} = 'gap' and ${learnings.content} like ${`%Gaptown ${run}%`}`)
    await db.delete(contacts).where(sql`${contacts.name} = ${name}`)
    console.log('{}')
  } else throw new Error('Use: seed <run> | clean <run>')
})
process.exit(0)
