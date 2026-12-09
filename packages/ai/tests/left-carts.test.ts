/**
 * Left carts: a checkout left on the online store becomes one "Finish your order" follow-up in the chat of a customer
 * who has written to the shop, and only theirs. Seen again on every 15-minute check, it is still one; strangers,
 * opted-out customers and a second cart within 7 days get nothing.
 *
 * Made-up customers in the dev shop (no Shopify needed: the carts are given as Shopify would list them), all removed
 * afterwards; nothing is sent. Follow-ups make no AI calls.
 */
import { randomUUID } from 'node:crypto'
import { type LeftCart, recordLeftCarts } from '@harbor/connectors'
import {
  contacts,
  conversations,
  eq,
  getDb,
  goals,
  inArray,
  inboxes,
  messages,
  routines,
  shopEvents,
  sql,
} from '@harbor/db'
import { expect, it } from 'vitest'
import { addRoutineFromTemplate, findTemplate, runRoutine } from '../src/index.ts'
import { inDevShop } from './shop.ts'

type Setup = {
  carts: LeftCart[]
  /** The chats of Sita (matched by phone) and Ram (by email); the stranger never wrote, one customer opted out. */
  sita: string
  ram: string
  stranger: string
  routine: string
  cart: (id: string, contact: { phone?: string; email?: string }) => LeftCart
  eventsFor: (ids: string[]) => Promise<(typeof shopEvents.$inferSelect)[]>
}

/** Four made-up customers, their carts and the finish-order routine; all removed afterwards. */
function withCarts(fn: (s: Setup) => Promise<void>) {
  return inDevShop(async () => {
    const db = getDb()
    // A fresh number per test, so a cart left by an earlier run never matches.
    const stamp = String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
    const prefix = `gid://shopify/AbandonedCheckout/test-${stamp}-`
    const made = { contacts: [] as string[], routine: '' }
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).where(eq(inboxes.channel, 'widget')).limit(1)
    if (!inbox) throw new Error('The dev shop needs a website chat inbox')

    /** A made-up customer; `chatted` gives them a message to the shop. */
    const customer = async (values: { phone?: string; email?: string; optedOut?: boolean }, chatted = true) => {
      const [c] = await db
        .insert(contacts)
        .values({
          name: `Test cart ${made.contacts.length + 1}`,
          phone: values.phone ?? null,
          email: values.email ?? null,
          optedOutAt: values.optedOut ? new Date() : null,
        })
        .returning({ id: contacts.id })
      if (!c) throw new Error('contact insert failed')
      made.contacts.push(c.id)
      const [conv] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: c.id })
        .returning({ id: conversations.id })
      if (!conv) throw new Error('conversation insert failed')
      if (chatted) {
        await db.insert(messages).values({
          conversationId: conv.id,
          direction: 'inbound',
          senderType: 'contact',
          content: 'Do you have this in M?',
          status: 'received',
        })
      }
      return conv.id
    }
    const cart = (id: string, contact: { phone?: string; email?: string }): LeftCart => ({
      id: `${prefix}${id}`,
      url: `https://example.myshopify.com/checkouts/test-${id}/recover`,
      updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      name: 'Test',
      phones: contact.phone ? [contact.phone] : [],
      email: contact.email ?? null,
      total: 'Rs 2,400',
      items: ['Red kurta (M)'],
    })

    try {
      const template = findTemplate('finish-order')
      if (!template) throw new Error('No finish-order template')
      made.routine = (await addRoutineFromTemplate(template)).id
      const sita = await customer({ phone: `+977 98${stamp}21` })
      const stranger = await customer({ phone: `+977 98${stamp}22` }, false)
      await customer({ email: `test-${stamp}@example.com`, optedOut: true })
      const ram = await customer({ email: `Test-Ram-${stamp}@Example.com` })
      await fn({
        sita,
        ram,
        stranger,
        routine: made.routine,
        cart,
        carts: [
          // Shopify gives the number in its own format: still Sita.
          cart('sita', { phone: `98${stamp}21` }),
          cart('stranger', { phone: `98${stamp}22` }),
          cart('opted-out', { email: `test-${stamp}@example.com` }),
          cart('ram', { email: `test-ram-${stamp}@example.com` }),
        ],
        eventsFor: (ids) => db.select().from(shopEvents).where(inArray(shopEvents.subjectId, ids)),
      })
    } finally {
      await db.delete(shopEvents).where(sql`${shopEvents.subjectId} like ${`${prefix}%`}`)
      if (made.contacts.length) {
        await db.delete(conversations).where(inArray(conversations.contactId, made.contacts))
        await db.delete(contacts).where(inArray(contacts.id, made.contacts))
      }
      if (made.routine) await db.delete(routines).where(eq(routines.id, made.routine))
    }
  })
}

/** The routine run for a recorded cart event. */
const runFor = (routineId: string, e: typeof shopEvents.$inferSelect) =>
  runRoutine({
    routineId,
    source: 'event',
    key: `test-${e.id}`,
    event: { id: e.id, type: 'checkout.abandoned', subjectId: e.subjectId, summary: e.summary },
  })

const goalsIn = (conversationId: string) => getDb().select().from(goals).where(eq(goals.conversationId, conversationId))

it('records carts only for customers who wrote to the shop and didn’t opt out, matched by phone or email', () =>
  withCarts(async ({ carts, sita, ram, eventsFor }) => {
    const recorded = await recordLeftCarts(getDb(), carts)
    const events = await eventsFor(carts.map((c) => c.id))
    const of = (who: string) => events.find((e) => e.subjectId.endsWith(`-${who}`))
    expect(of('sita')?.data?.cart?.conversationId).toBe(sita)
    // Email matched whatever its case.
    expect(of('ram')?.data?.cart?.conversationId).toBe(ram)
    expect(of('stranger')).toBeUndefined()
    expect(of('opted-out')).toBeUndefined()
    expect(recorded).toBe(2)
  }))

it('records nothing new when later checks see the same carts', () =>
  withCarts(async ({ carts, eventsFor }) => {
    const db = getDb()
    await recordLeftCarts(db, carts)
    expect((await recordLeftCarts(db, carts)) + (await recordLeftCarts(db, carts))).toBe(0)
    expect(await eventsFor(carts.map((c) => c.id))).toHaveLength(2)
  }))

it('starts one follow-up in her chat, with one message at most and the cart and its link, even for the event twice', () =>
  withCarts(async ({ carts, sita, routine, eventsFor }) => {
    await recordLeftCarts(getDb(), carts)
    const [event] = await eventsFor(carts.filter((c) => c.id.endsWith('-sita')).map((c) => c.id))
    if (!event) throw new Error('Sita’s cart wasn’t recorded')

    const first = await runFor(routine, event)
    const started = await goalsIn(sita)
    expect(started, JSON.stringify(first?.run)).toHaveLength(1)
    expect(started[0]?.maxAttempts).toBe(1)
    expect(started[0]?.objective).toContain('Red kurta (M)')
    expect(started[0]?.objective).toContain('/recover')

    expect(await runFor(routine, event)).toBeFalsy()
    expect(await goalsIn(sita)).toHaveLength(1)
  }))

it('sends no second message for a second cart within 7 days', () =>
  withCarts(async ({ carts, sita, routine, cart, eventsFor }) => {
    const db = getDb()
    await recordLeftCarts(db, carts)
    const [event] = await eventsFor(carts.filter((c) => c.id.endsWith('-sita')).map((c) => c.id))
    if (!event) throw new Error('Sita’s cart wasn’t recorded')
    await runFor(routine, event)
    await db.update(goals).set({ status: 'done' }).where(eq(goals.conversationId, sita))

    const phone = carts[0]?.phones[0] ?? ''
    const next = cart(`sita-2-${randomUUID().slice(0, 4)}`, { phone })
    await recordLeftCarts(db, [next])
    const [nextEvent] = await eventsFor([next.id])
    if (!nextEvent) throw new Error('The second cart wasn’t recorded')
    await runFor(routine, nextEvent)
    expect(await goalsIn(sita)).toHaveLength(1)
  }))
