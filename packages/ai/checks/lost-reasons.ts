import { writeFileSync } from 'node:fs'
import {
  chatResults,
  chatReviews,
  contacts,
  conversations,
  eq,
  getDb,
  inArray,
  inShop,
  messages,
  productSearches,
  shopEvents,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import { knownLostReason } from '../src/lost-reasons.ts'

/**
 * Why a lost chat didn't buy, from facts the shop already has, with no AI (made-up chats in the dev shop, removed
 * afterwards):
 *   - the quality check found the AI lost the sale → ai_mistake, with its finding as the note;
 *   - the quality check saw their last message unanswered → slow_or_no_reply;
 *   - passed to the team and no teammate replied → slow_or_no_reply; with a teammate reply, the chat must tell;
 *   - every product search found nothing → not_found, with what they looked for;
 *   - none of these → null, so the AI reads the chat.
 * Writes lost-reasons.report.json.
 *
 *   pnpm --filter @harbor/ai check:lost-reasons
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from inboxes limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop with an inbox in the dev database')
const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms)

await inShop(shop.id, async () => {
  const [inbox] = await db.execute<{ id: string }>(sql`select id from inboxes limit 1`).then((r) => r.rows)
  if (!inbox) throw new Error('No inbox')
  const [contact] = await db.insert(contacts).values({ name: 'Lost reasons check' }).returning({ id: contacts.id })
  if (!contact) throw new Error('No contact')
  const chats: string[] = []
  const start = ago(5 * 24 * HOUR)
  const end = ago(5 * 24 * HOUR - HOUR)
  /** A lost stretch from `start` to `end`, in a new chat. */
  const lost = async () => {
    const [c] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id, lastMessageAt: end })
      .returning({ id: conversations.id })
    if (!c) throw new Error('No chat')
    chats.push(c.id)
    const [row] = await db
      .insert(chatResults)
      .values({ conversationId: c.id, startedAt: start, endedAt: end, shopping: true, result: 'lost', settledAt: end })
      .returning()
    if (!row) throw new Error('No result')
    return row
  }
  const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000)

  try {
    const faulted = await lost()
    await db.insert(chatReviews).values({
      conversationId: faulted.conversationId,
      coversUntil: end,
      flagged: true,
      score: 2,
      issues: [{ kind: 'missed-sale', reply: 2, problem: 'Never offered to place the order' }],
    })
    const a = await knownLostReason(db, faulted)
    check(
      'a quality finding that the AI lost the sale → ai_mistake, with the finding',
      a?.reason === 'ai_mistake' && a.note === 'Never offered to place the order',
      JSON.stringify(a),
    )

    const unanswered = await lost()
    await db
      .insert(chatReviews)
      .values({ conversationId: unanswered.conversationId, coversUntil: end, signals: { unanswered: true } })
    const b = await knownLostReason(db, unanswered)
    check('their last message unanswered → slow_or_no_reply', b?.reason === 'slow_or_no_reply', JSON.stringify(b))

    const handedNoReply = await lost()
    await db.insert(shopEvents).values({
      type: 'chat.handover',
      subjectId: handedNoReply.conversationId,
      summary: 'Asked for a person',
      createdAt: at(20),
    })
    const c = await knownLostReason(db, handedNoReply)
    check('passed to the team with no teammate reply → slow_or_no_reply', c?.reason === 'slow_or_no_reply')

    const handedReplied = await lost()
    await db.insert(shopEvents).values({
      type: 'chat.handover',
      subjectId: handedReplied.conversationId,
      summary: 'Asked for a person',
      createdAt: at(20),
    })
    await db.insert(messages).values({
      conversationId: handedReplied.conversationId,
      direction: 'outbound',
      senderType: 'user',
      status: 'sent',
      content: 'Hi, I can help',
      createdAt: at(30),
    })
    const d = await knownLostReason(db, handedReplied)
    check('a teammate replied after the handover → the chat must tell', d === null, JSON.stringify(d))

    const notFound = await lost()
    await db.insert(productSearches).values({
      conversationId: notFound.conversationId,
      query: 'red silk scarf',
      funnel: { active: 10, matched: 0, fit: 0, shown: 0 },
      missed: 'nothing in red silk',
      createdAt: at(10),
    })
    const e = await knownLostReason(db, notFound)
    check(
      'every search found nothing → not_found, with what they looked for',
      e?.reason === 'not_found' && Boolean(e.note?.includes('red silk scarf')),
      JSON.stringify(e),
    )

    const plain = await lost()
    check('no fact → null, so the AI reads the chat', (await knownLostReason(db, plain)) === null)
  } finally {
    if (chats.length) {
      await db.delete(shopEvents).where(inArray(shopEvents.subjectId, chats))
      await db.delete(productSearches).where(inArray(productSearches.conversationId, chats))
    }
    // Chats, messages, reviews and results go with the contact.
    await db.delete(contacts).where(eq(contacts.id, contact.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./lost-reasons.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
