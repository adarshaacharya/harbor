/**
 * Left carts eval: a checkout left on the online store becomes one "Finish your order" follow-up in the chat of a
 * customer who has written to the shop, and only theirs. Seen again on every 15-minute check, it is still one;
 * strangers, opted-out customers and a second cart within 7 days get nothing.
 *
 * Made-up customers in the dev shop (no Shopify needed: the carts are given as Shopify would list them), all
 * removed afterwards; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval:left-carts
 */
import { type LeftCart, recordLeftCarts } from '@omni/connectors'
import {
  contacts,
  conversations,
  eq,
  getDb,
  goals,
  inArray,
  inboxes,
  inShop,
  messages,
  routines,
  shopEvents,
  sql,
} from '@omni/db'
import { addRoutineFromTemplate, findTemplate, runRoutine } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

const stamp = Date.now().toString().slice(-6)
const cart = (id: string, contact: { phone?: string; email?: string }): LeftCart => ({
  id: `gid://shopify/AbandonedCheckout/eval-${stamp}-${id}`,
  url: `https://example.myshopify.com/checkouts/eval-${id}/recover`,
  updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  name: 'Eval',
  phones: contact.phone ? [contact.phone] : [],
  email: contact.email ?? null,
  total: 'Rs 2,400',
  items: ['Red kurta (M)'],
})

await inShop(shop.id, async () => {
  const made = { contacts: [] as string[], routine: '' }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).where(eq(inboxes.channel, 'widget')).limit(1)
  if (!inbox) throw new Error('The dev shop needs a website chat inbox')

  /** A made-up customer; `chatted` gives them a message to the shop. */
  const customer = async (values: { phone?: string; email?: string; optedOut?: boolean }, chatted = true) => {
    const [c] = await db
      .insert(contacts)
      .values({
        name: `Eval cart ${made.contacts.length + 1}`,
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
  const eventsFor = (ids: string[]) => db.select().from(shopEvents).where(inArray(shopEvents.subjectId, ids))

  let passed = 0
  let total = 0
  const check = (label: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
  }

  try {
    console.log('# Left carts eval\n')
    const template = findTemplate('finish-order')
    if (!template) throw new Error('No finish-order template')
    made.routine = (await addRoutineFromTemplate(template)).id

    const sita = await customer({ phone: `+977 98${stamp}21` })
    const stranger = await customer({ phone: `+977 98${stamp}22` }, false)
    await customer({ email: `eval-${stamp}@example.com`, optedOut: true })
    const ram = await customer({ email: `Eval-Ram-${stamp}@Example.com` })

    const carts = [
      // Shopify gives the number in its own format: still Sita.
      cart('sita', { phone: `98${stamp}21` }),
      cart('stranger', { phone: `98${stamp}22` }),
      cart('opted-out', { email: `eval-${stamp}@example.com` }),
      cart('ram', { email: `eval-ram-${stamp}@example.com` }),
    ]
    const recorded = await recordLeftCarts(db, carts)
    const events = await eventsFor(carts.map((c) => c.id))
    const of = (who: string) => events.find((e) => e.subjectId.endsWith(`-${who}`))
    check('a customer who chatted is matched by phone', of('sita')?.data?.cart?.conversationId === sita)
    check('...and another by email, whatever the case', of('ram')?.data?.cart?.conversationId === ram)
    check('someone who never wrote to the shop is left alone', !of('stranger') && Boolean(stranger))
    check('a customer who opted out is left alone', !of('opted-out'))
    check('two carts recorded', recorded === 2, String(recorded))

    // The 15-minute check sees the same carts again, and again.
    const again = (await recordLeftCarts(db, carts)) + (await recordLeftCarts(db, carts))
    check(
      'seen again on later checks: nothing new',
      again === 0 && (await eventsFor(carts.map((c) => c.id))).length === 2,
    )

    const sitaEvent = of('sita')
    if (sitaEvent) {
      const event = {
        id: sitaEvent.id,
        type: 'checkout.abandoned' as const,
        subjectId: sitaEvent.subjectId,
        summary: sitaEvent.summary,
      }
      const first = await runRoutine({ routineId: made.routine, source: 'event', key: `eval-${sitaEvent.id}`, event })
      const started = await db.select().from(goals).where(eq(goals.conversationId, sita))
      check('the routine starts one follow-up in her chat', started.length === 1, JSON.stringify(first?.run))
      check(
        '...with one message at most, and the cart and its link',
        started[0]?.maxAttempts === 1 &&
          Boolean(started[0]?.objective.includes('Red kurta (M)')) &&
          Boolean(started[0]?.objective.includes('/recover')),
        started[0]?.objective,
      )
      const twice = await runRoutine({ routineId: made.routine, source: 'event', key: `eval-${sitaEvent.id}`, event })
      check(
        'the same event twice: still one follow-up',
        !twice && (await db.select().from(goals).where(eq(goals.conversationId, sita))).length === 1,
      )

      // A new cart days later in the same week: the 7-day rule holds.
      await db.update(goals).set({ status: 'done' }).where(eq(goals.conversationId, sita))
      const next = cart('sita-2', { phone: `98${stamp}21` })
      await recordLeftCarts(db, [next])
      const [nextEvent] = await eventsFor([next.id])
      if (nextEvent) {
        await runRoutine({
          routineId: made.routine,
          source: 'event',
          key: `eval-${nextEvent.id}`,
          event: {
            id: nextEvent.id,
            type: 'checkout.abandoned',
            subjectId: nextEvent.subjectId,
            summary: nextEvent.summary,
          },
        })
      }
      check(
        'a second cart within 7 days: no second message',
        Boolean(nextEvent) && (await db.select().from(goals).where(eq(goals.conversationId, sita))).length === 1,
      )
    }
  } finally {
    const ids = [...made.contacts]
    if (ids.length) {
      await db
        .delete(shopEvents)
        .where(sql`${shopEvents.subjectId} like ${`gid://shopify/AbandonedCheckout/eval-${stamp}-%`}`)
      await db.delete(conversations).where(inArray(conversations.contactId, ids))
      await db.delete(contacts).where(inArray(contacts.id, ids))
    }
    if (made.routine) await db.delete(routines).where(eq(routines.id, made.routine))
  }
  recordEval('left-carts', 'left carts', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
