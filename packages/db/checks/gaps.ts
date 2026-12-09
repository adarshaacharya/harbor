/**
 * Questions the AI couldn't answer, with made-up customers and chats in the dev shop (removed afterwards) and no AI:
 * a noted question becomes a waiting gap; the same question in other words from another chat counts it again; the
 * same chat asking twice counts once; a different town stays its own question; two chats at once still make one;
 * emails and phone numbers never reach the owner's list; one the team marked "Not needed" stays that way. Writes
 * gaps.report.json.
 *
 *   pnpm --filter @harbor/db check:gaps
 */

import { writeFileSync } from 'node:fs'
import { log } from '@harbor/log'
import { contacts, conversations, eq, getDb, inArray, inboxes, inShop, learnings, noteGap, sql } from '../src/index.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const run = Date.now().toString().slice(-6)
await inShop(shop.id, async () => {
  const made: string[] = []
  // A made-up town per run, so the dev shop's own gaps never match.
  const town = `Gapville${run}`
  const gapsAbout = (word: string) =>
    db
      .select()
      .from(learnings)
      .where(sql`${learnings.kind} = 'gap' and ${learnings.content} ilike ${`%${word}%`}`)
  try {
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) throw new Error('No inbox')
    const chats: string[] = []
    for (let i = 0; i < 5; i++) {
      const [contact] = await db
        .insert(contacts)
        .values({ name: `Gap check ${run} ${i}` })
        .returning({ id: contacts.id })
      if (!contact) throw new Error('No contact')
      made.push(contact.id)
      const [chat] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: contact.id })
        .returning({ id: conversations.id })
      if (!chat) throw new Error('No chat')
      chats.push(chat.id)
    }
    const [a, b, c, d, e] = chats as [string, string, string, string, string]

    await noteGap(db, { conversationId: a, question: `Do you deliver to ${town}?` })
    let rows = await gapsAbout(town)
    check(
      'a noted question is a waiting gap, asked once',
      rows.length === 1 && rows[0]?.status === 'proposed' && rows[0]?.count === 1,
      JSON.stringify(rows.map((r) => [r.status, r.count])),
    )

    await noteGap(db, { conversationId: b, question: `Can you deliver to ${town}?` })
    rows = await gapsAbout(town)
    check(
      'the same question in other words from another chat counts it again',
      rows.length === 1 && rows[0]?.count === 2 && rows[0]?.conversationIds.join() === [a, b].join(),
      JSON.stringify(rows.map((r) => [r.count, r.conversationIds])),
    )

    await noteGap(db, { conversationId: b, question: `Do you deliver to ${town}?` })
    rows = await gapsAbout(town)
    check('the same chat asking again counts once', rows.length === 1 && rows[0]?.count === 2, `${rows[0]?.count}`)

    await noteGap(db, { conversationId: c, question: `Do you deliver to Other${run}?` })
    check(
      'a different town stays its own question',
      (await gapsAbout(`Other${run}`)).length === 1 && (await gapsAbout(town))[0]?.count === 2,
    )

    await Promise.all([
      inShop(shop.id, () => noteGap(db, { conversationId: d, question: `Is the Gapcheck${run} kurta cotton?` })),
      inShop(shop.id, () => noteGap(db, { conversationId: e, question: `Is the Gapcheck${run} kurta cotton?` })),
    ])
    rows = await gapsAbout(`Gapcheck${run}`)
    check(
      'two chats asking at once make one gap, asked twice',
      rows.length === 1 && rows[0]?.count === 2,
      JSON.stringify(rows.map((r) => r.count)),
    )

    await noteGap(db, {
      conversationId: a,
      question: `Can Tracewell${run} pay later? Write to sita.rai@example.com or call +977 980-1234567`,
    })
    const [contactsGap] = await gapsAbout(`Tracewell${run}`)
    check(
      'emails and phone numbers never reach the owner’s list',
      Boolean(contactsGap) && !/@|980|1234567/.test(`${contactsGap?.content} ${contactsGap?.title}`),
      contactsGap?.content,
    )

    const [other] = await gapsAbout(`Other${run}`)
    if (other) await db.update(learnings).set({ status: 'rejected' }).where(eq(learnings.id, other.id))
    await noteGap(db, { conversationId: d, question: `Do you deliver to Other${run}?` })
    rows = await gapsAbout(`Other${run}`)
    check(
      'one the team marked “Not needed” stays that way',
      rows.length === 1 && rows[0]?.status === 'rejected' && rows[0]?.count === 1,
      JSON.stringify(rows.map((r) => [r.status, r.count])),
    )
  } finally {
    await db.delete(learnings).where(sql`${learnings.kind} = 'gap' and ${learnings.content} ilike ${`%${run}%`}`)
    if (made.length) await db.delete(contacts).where(inArray(contacts.id, made))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./gaps.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
