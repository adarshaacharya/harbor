import { writeFileSync } from 'node:fs'
import type { ChannelAdapter } from '@harbor/channels'
import { contactIdentities, contacts, conversations, eq, getDb, inboxes, inShop, messages, sql } from '@harbor/db'
import { log } from '@harbor/log'
import { deleteUpload, saveUpload } from '@harbor/storage'
import { processSend } from '../src/reply.ts'

/**
 * A message is never sent twice: against a fake channel and made-up records in the dev shop (removed afterwards),
 * with no real WhatsApp and no AI. A send that fails on its second photo carries on from that photo when retried;
 * a send whose last save failed after every part went out sends nothing more; a template is sent once.
 * Writes what it saw to send-once.report.json.
 *
 *   pnpm --filter @harbor/worker check:send
 */
const delivered: string[] = []
let failOn: string | null = null
const label = (m: { text?: string; caption?: string; path?: string }) =>
  m.path ? `photo ${m.path.slice(-8)}` : `text ${String(m.text ?? '').slice(0, 12)}`
const fake: ChannelAdapter = {
  channel: 'widget',
  async sendText(m) {
    const name = label(m)
    if (failOn === name) {
      failOn = null
      throw new Error('channel busy')
    }
    delivered.push(name)
    return { externalId: `x-${delivered.length}-${Date.now()}` }
  },
  async sendMedia(m) {
    const name = label(m)
    if (failOn === name) {
      failOn = null
      throw new Error('channel busy')
    }
    delivered.push(name)
    return { externalId: `x-${delivered.length}-${Date.now()}` }
  },
  async sendTemplate(m) {
    delivered.push(`template ${m.name}`)
    return { externalId: `t-${Date.now()}` }
  },
} as ChannelAdapter

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}
const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
const shop = shops[0]
if (!shop) throw new Error('No shop in the dev database')
// A 1×1 PNG, twice under different names.
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  ),
)

await inShop(shop.id, async () => {
  const [inbox] = await db
    .insert(inboxes)
    .values({ channel: 'widget', name: 'Send check', externalAccountId: `send-check-${Date.now()}` })
    .returning({ id: inboxes.id })
  const [contact] = await db.insert(contacts).values({ name: 'Send check' }).returning({ id: contacts.id })
  if (!inbox || !contact) throw new Error('No inbox or contact')
  const files: string[] = []
  try {
    await db
      .insert(contactIdentities)
      .values({ contactId: contact.id, channel: 'widget', externalId: `v-${contact.id}` })
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('No chat')
    const [a, b] = [await saveUpload(png, 'image/png'), await saveUpload(png, 'image/png')]
    files.push(a, b)
    const words = `Here are both colours. ${'Details. '.repeat(140)}`
    const message = async (values: Partial<typeof messages.$inferInsert>) => {
      const [m] = await db
        .insert(messages)
        .values({
          conversationId: chat.id,
          direction: 'outbound',
          senderType: 'ai',
          status: 'pending',
          content: words,
          ...values,
        })
        .returning({ id: messages.id })
      if (!m) throw new Error('No message')
      return m.id
    }
    const adapters = { widget: fake }
    const status = async (id: string) =>
      (
        await db
          .select({ status: messages.status, parts: messages.sentParts })
          .from(messages)
          .where(eq(messages.id, id))
      )[0]

    // 1. Two photos and a long text; the second photo fails the first time.
    const m1 = await message({
      attachments: [
        { type: 'image', url: a, name: 'a.png' },
        { type: 'image', url: b, name: 'b.png' },
      ],
    })
    failOn = `photo ${b.slice(-8)}`
    const first = await processSend(db, adapters, m1).then(
      () => null,
      (e: Error) => e,
    )
    check('the send stops at the failing photo', Boolean(first) && delivered.length === 1, delivered.join(', '))
    await processSend(db, adapters, m1)
    const once = new Set(delivered).size === delivered.length
    check(
      'the retry carries on: each part reaches the customer once',
      once && delivered.length === 3 && (await status(m1))?.status === 'sent',
      delivered.join(', '),
    )

    // 2. Every part went out, but saving "sent" failed: the retry sends nothing more.
    delivered.length = 0
    await db.update(messages).set({ status: 'pending' }).where(eq(messages.id, m1))
    await processSend(db, adapters, m1)
    check(
      'a retry after every part went out sends nothing',
      delivered.length === 0 && (await status(m1))?.status === 'sent',
      delivered.join(', '),
    )

    // 3. A template, retried after it went out.
    delivered.length = 0
    const m2 = await message({
      content: 'Your order is on its way',
      template: { name: 'order_update', language: 'en' },
    })
    await processSend(db, adapters, m2)
    await db.update(messages).set({ status: 'pending' }).where(eq(messages.id, m2))
    await processSend(db, adapters, m2)
    check('a template is sent once', delivered.length === 1, delivered.join(', '))

    // 4. A plain text message still goes out normally.
    delivered.length = 0
    const m3 = await message({ content: 'Thanks!' })
    await processSend(db, adapters, m3)
    check(
      'a plain text goes out once and is marked sent',
      delivered.length === 1 && (await status(m3))?.status === 'sent',
    )
  } finally {
    for (const f of files) await deleteUpload(f).catch(() => undefined)
    await db.delete(conversations).where(eq(conversations.contactId, contact.id))
    await db.delete(contactIdentities).where(eq(contactIdentities.contactId, contact.id))
    await db.delete(contacts).where(eq(contacts.id, contact.id))
    await db.delete(inboxes).where(eq(inboxes.id, inbox.id))
  }
})

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./send-once.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
