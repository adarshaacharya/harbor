/**
 * What a website visitor gives before the chat (the widget's ask-first form) lands on their customer profile, with
 * a made-up visitor in the dev shop's website chat (removed afterwards) and no AI (the reply job goes nowhere): a new
 * visitor's name and phone are kept, the phone in the shop's standard form; an email goes to the email; given again
 * later, details fill only what the profile lacks and never overwrite. Writes visitor-details.report.json.
 *
 *   pnpm --filter @harbor/worker check:visitor-details
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createWidgetAdapter } from '@harbor/channels'
import { contactIdentities, contacts, eq, getDb, inShop, sql, webhookEvents } from '@harbor/db'
import { log } from '@harbor/log'
import type { WidgetInboundPayload } from '@harbor/shared'
import type { PgBoss } from 'pg-boss'
import { processInboundEvent } from '../src/inbound.ts'

const results: { check: string; ok: boolean; detail: string }[] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ check: name, ok, detail })
  log.info(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const db = getDb()
const { rows } = await db.execute<{ key: string; shop: string }>(
  sql`select external_account_id as key, shop_id as shop from inboxes where channel = 'widget' limit 1`,
)
const widget = rows[0]
if (!widget) throw new Error('The dev database has no website chat')
// Queued jobs (the AI reply) go nowhere.
const boss = { send: async () => null } as unknown as PgBoss
const adapters = { widget: createWidgetAdapter() }

/** One visitor message through the worker, as the widget's API stores it. */
async function arrive(visitorId: string, visitor?: WidgetInboundPayload['visitor']) {
  const payload: WidgetInboundPayload = {
    inboxKey: widget.key,
    visitorId,
    messageId: `widget:${randomUUID()}`,
    text: 'Do you ship to Pokhara?',
    visitor,
    sentAt: new Date().toISOString(),
  }
  const [event] = await db.insert(webhookEvents).values({ source: 'widget', payload }).returning()
  if (!event) throw new Error('No event')
  await processInboundEvent(db, boss, adapters, event.id)
}

const contactOf = (visitorId: string) =>
  inShop(widget.shop, async () => {
    const [row] = await db
      .select({ id: contacts.id, name: contacts.name, phone: contacts.phone, email: contacts.email })
      .from(contactIdentities)
      .innerJoin(contacts, eq(contacts.id, contactIdentities.contactId))
      .where(eq(contactIdentities.externalId, visitorId))
    return row
  })

const made: string[] = []
try {
  const byPhone = `check-${randomUUID()}`
  await arrive(byPhone, { name: 'Maya Check', reach: '9841234567' })
  const a = await contactOf(byPhone)
  if (a) made.push(a.id)
  const [{ country } = { country: null }] = await inShop(widget.shop, () =>
    db.execute<{ country: string | null }>(sql`select country from workspace_settings limit 1`).then((r) => r.rows),
  )
  check(
    'a new visitor’s name and phone are kept, the phone in standard form',
    a?.name === 'Maya Check' && Boolean(a.phone?.startsWith('+')) && a.email === null,
    JSON.stringify({ a, country }),
  )

  const byEmail = `check-${randomUUID()}`
  await arrive(byEmail, { name: 'Ravi Check', reach: 'ravi@example.test' })
  const b = await contactOf(byEmail)
  if (b) made.push(b.id)
  check('an email goes to the email', b?.email === 'ravi@example.test' && b.phone === null, JSON.stringify(b))

  await arrive(byEmail, { name: 'Someone Else', reach: '9800000000' })
  const b2 = await contactOf(byEmail)
  check(
    'given again: fills what was empty, never overwrites',
    b2?.name === 'Ravi Check' && b2.email === 'ravi@example.test' && Boolean(b2.phone),
    JSON.stringify(b2),
  )

  const plain = `check-${randomUUID()}`
  await arrive(plain)
  const c = await contactOf(plain)
  if (c) made.push(c.id)
  check('no form: no details', c?.name === null && c.phone === null && c.email === null, JSON.stringify(c))
} finally {
  await inShop(widget.shop, async () => {
    for (const id of made) await db.delete(contacts).where(eq(contacts.id, id))
  })
}

const passed = results.filter((r) => r.ok).length
writeFileSync(
  new URL('./visitor-details.report.json', import.meta.url),
  `${JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2)}\n`,
)
log.info(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
