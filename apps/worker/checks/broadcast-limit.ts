import { writeFileSync } from 'node:fs'
import {
  broadcasts,
  contactIdentities,
  contacts,
  conversations,
  eq,
  getDb,
  inArray,
  inboxes,
  inShop,
  messages,
  sql,
} from '@harbor/db'
import { log } from '@harbor/log'
import type { PgBoss } from 'pg-boss'
import { processBroadcast } from '../src/broadcast.ts'

/**
 * A broadcast stops at the WhatsApp number's daily limit on new chats and goes on later: against made-up records in
 * the dev shop (removed afterwards) and a fake job queue, with no real WhatsApp and no AI. A number allowed 2 new
 * chats a day and a broadcast to 3 customers: 2 go out, the broadcast waits an hour; once the limit allows more, the
 * rest go and nobody gets it twice. Writes what it saw to broadcast-limit.report.json.
 *
 *   pnpm --filter @harbor/worker check:broadcast-limit
 */
const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const jobs: { name: string; data: unknown; options?: { startAfter?: number } }[] = []
const boss = {
  send: async (name: string, data: unknown, options?: { startAfter?: number }) => {
    jobs.push({ name, data, options })
    return 'job'
  },
} as unknown as PgBoss

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')
const tag = `limit-check-${Date.now()}`

await inShop(shop.id, async () => {
  const [inbox] = await db
    .insert(inboxes)
    .values({
      channel: 'whatsapp',
      name: 'Limit check',
      externalAccountId: tag,
      config: { health: { quality: 'GREEN', dailyLimit: 2, status: 'CONNECTED' } },
    })
    .returning({ id: inboxes.id })
  if (!inbox) throw new Error('inbox not saved')
  const people = await db
    .insert(contacts)
    .values([1, 2, 3].map((n) => ({ name: `Limit ${n}`, labels: [tag] })))
    .returning({ id: contacts.id })
  await db
    .insert(contactIdentities)
    .values(people.map((p, n) => ({ contactId: p.id, channel: 'whatsapp' as const, externalId: `${tag}-${n}` })))
  const ids = people.map((p) => p.id)
  try {
    const [broadcast] = await db
      .insert(broadcasts)
      .values({
        name: 'Limit check',
        inboxId: inbox.id,
        template: { name: 'hello', language: 'en', components: [{ type: 'BODY', text: 'Hello' }] },
        variables: { header: [], body: [] },
        audience: { type: 'label', label: tag },
      })
      .returning({ id: broadcasts.id })
    if (!broadcast) throw new Error('broadcast not saved')
    const sent = async () =>
      (
        await db
          .select({ contactId: conversations.contactId })
          .from(messages)
          .innerJoin(conversations, eq(conversations.id, messages.conversationId))
          .where(eq(conversations.inboxId, inbox.id))
      ).map((m) => m.contactId)
    const state = async () =>
      (await db
        .select()
        .from(broadcasts)
        .where(eq(broadcasts.id, broadcast.id))
        .then((r) => r[0])) ?? null

    await processBroadcast(db, boss, broadcast.id)
    let after = await state()
    check('stops at the limit: 2 of 3 sent', (await sent()).length === 2, `sent ${(await sent()).length}`)
    check('still sending, waiting for the limit', after?.status === 'sending' && Boolean(after.waitingUntil))
    const retry = jobs.find((j) => j.name !== 'send-message' && j.options?.startAfter)
    check('goes on in an hour', retry?.options?.startAfter === 3600, JSON.stringify(retry))

    // Run again with no room: nothing more goes out.
    await processBroadcast(db, boss, broadcast.id)
    check('no room yet: still 2 sent', (await sent()).length === 2)

    // Meta raises the limit: the rest goes, once each.
    await db
      .update(inboxes)
      .set({ config: { health: { quality: 'GREEN', dailyLimit: 1000, status: 'CONNECTED' } } })
      .where(eq(inboxes.id, inbox.id))
    await processBroadcast(db, boss, broadcast.id)
    after = await state()
    const all = await sent()
    check('with room, the third goes out', all.length === 3, `sent ${all.length}`)
    check('nobody gets it twice', new Set(all).size === all.length)
    check('finished, not waiting', after?.status === 'sent' && after.waitingUntil === null)
  } finally {
    await db.delete(inboxes).where(eq(inboxes.id, inbox.id))
    await db.delete(contacts).where(inArray(contacts.id, ids))
  }
})

writeFileSync(new URL('./broadcast-limit.report.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`)
const failed = results.filter((r) => !r.ok).length
log.info(`${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
