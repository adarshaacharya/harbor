/**
 * Sample data for the AI's day page on the dev database: four customers' chats from today (a sale paid by eSewa, a
 * slip checked, a handover, a torn parcel), a refund the AI is holding, an action approved 12 times before (so the
 * page asks to let it run on its own), a few order steps, and a restock routine that stopped halfway after changing
 * its own notes, and a link the AI sent that led to the sale. Run it again to start fresh; --remove takes it all out. The browser tests use the same data.
 *
 *   npx tsx --env-file=../../.env scripts/ai-day-demo.ts            add (first removing an earlier sample)
 *   npx tsx --env-file=../../.env scripts/ai-day-demo.ts --remove   remove
 */

import {
  aiActivity,
  and,
  approvals,
  asActor,
  asc,
  bookings,
  contacts,
  conversations,
  customerThemes,
  eq,
  getDb,
  getWorkspace,
  inArray,
  inboxes,
  inShop,
  messages,
  missedSearches,
  orderEvents,
  orders,
  playbookRuns,
  playbooks,
  priceSuggestions,
  products,
  productVariants,
  reviews,
  revisions,
  routineRuns,
  routines,
  sql,
  testChatRuns,
  testChats,
  trackedLinks,
} from '@harbor/db'
import { askExpiresAt, riskOfKind, undoOfKind } from '@harbor/shared'

/** Marks what this script made: the customers' label and the routine's name. */
const MARK = 'ai-day-demo'
const ROUTINE = 'Restock check (sample)'
const remove = process.argv.includes('--remove')

const db = getDb()
const { rows } = await db.execute<{ shop_id: string; user_id: string }>(sql`
  select m.organization_id as shop_id, m.user_id from members m join users u on u.id = m.user_id
  where m.role = 'owner' and u.email <> 'e2e-owner@harbor.test' order by m.created_at limit 1`)
const shopId = rows[0]?.shop_id
const ownerId = rows[0]?.user_id
if (!shopId || !ownerId) throw new Error('The dev database needs a shop with an owner')

// Today's times, spread back from now but never before this morning, so "Today" shows them all.
const morning = new Date()
morning.setHours(0, 5, 0, 0)
/** The furthest back any sample time goes, in minutes. */
const LONGEST_AGO = 600
/**
 * A time that many minutes ago, but never before this morning: early in the day, times spread between morning and
 * now in the same order, so a reply still comes after the message it answers.
 */
const ago = (minutes: number) => {
  const now = Date.now()
  const real = now - minutes * 60_000
  if (real >= morning.getTime()) return new Date(real)
  return new Date(now - (now - morning.getTime()) * Math.min(minutes / LONGEST_AGO, 1))
}
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000)

/** The sample service's name; its bookings go with it. */
const SAMPLE_SERVICE = `Saree draping (${MARK})`

/** The link the AI sent in the sample sale, and its short code (the browser tests open it). */
const SAMPLE_LINK = 'https://example.com/maroon-kurta-set'
const SAMPLE_LINK_CODE = 'sample-maroon-kurta'

/** What sample customers asked for that isn't in the catalogue, and how many times. */
const SAMPLE_MISSED = [
  { query: 'red silk saree', times: 3 },
  { query: 'kids kurta', times: 1 },
]

/** The sample customer topics, by title. */
const SAMPLE_THEMES = ['Delivery outside the valley', 'Discounts for more than one']

/** The sample skill's name; its versions and uses go with it. */
const SAMPLE_SKILL = `Matching dupatta (${MARK})`

/** The sample test chat's name; its runs go with it. */
const SAMPLE_TEST = `Delivery to Pokhara (${MARK})`

async function clear() {
  await db.delete(playbooks).where(eq(playbooks.name, SAMPLE_SKILL))
  await db.delete(testChats).where(eq(testChats.name, SAMPLE_TEST))
  await db.delete(missedSearches).where(
    inArray(
      missedSearches.query,
      SAMPLE_MISSED.map((m) => m.query),
    ),
  )
  await db.delete(customerThemes).where(inArray(customerThemes.title, SAMPLE_THEMES))
  const [service] = await db.select({ id: products.id }).from(products).where(eq(products.name, SAMPLE_SERVICE))
  if (service) {
    await db.delete(bookings).where(eq(bookings.productId, service.id))
    await db.delete(products).where(eq(products.id, service.id))
  }
  const people = await db.select({ id: contacts.id }).from(contacts).where(sql`${MARK} = any(${contacts.labels})`)
  const ids = people.map((p) => p.id)
  // Orders keep their customer when a chat goes, so they go first; chats, messages, activity and approvals follow
  // the customers.
  if (ids.length) {
    await db.delete(orders).where(inArray(orders.contactId, ids))
    await db.delete(contacts).where(inArray(contacts.id, ids))
  }
  const [routine] = await db.select({ id: routines.id }).from(routines).where(eq(routines.name, ROUTINE))
  if (routine) {
    await db.execute(sql`delete from revisions where kind = 'routine' and item_id = ${routine.id}`)
    await db.delete(routines).where(eq(routines.id, routine.id))
    await db.execute(sql`delete from revisions where kind = 'routine' and item_id = ${routine.id}`)
  }
}

await inShop(shopId, async () => {
  await clear()
  if (remove) {
    console.log('Sample AI’s day data removed')
    return
  }
  const { currency } = await getWorkspace(db)
  const inboxOf = async (channel: 'instagram' | 'messenger' | 'whatsapp') => {
    const [found] = await db.select({ id: inboxes.id }).from(inboxes).where(eq(inboxes.channel, channel)).limit(1)
    const [any] = found ? [found] : await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!any) throw new Error('The dev shop needs an inbox')
    return any.id
  }

  /** A customer, their chat today, and what was said. */
  const chat = async (
    name: string,
    channel: 'instagram' | 'messenger' | 'whatsapp',
    lines: { who: 'customer' | 'ai'; text: string; at: Date; ready?: true }[],
  ) => {
    const [contact] = await db
      .insert(contacts)
      .values({ name, labels: [MARK] })
      .returning({ id: contacts.id })
    const [conversation] = await db
      .insert(conversations)
      .values({
        inboxId: await inboxOf(channel),
        contactId: contact?.id as string,
        status: 'open',
        // As a real chat has it, so the inbox and Settings › Channels show when it last talked.
        lastMessageAt: lines.length ? new Date(Math.max(...lines.map((l) => l.at.getTime()))) : null,
      })
      .returning({ id: conversations.id })
    for (const l of lines)
      await db.insert(messages).values({
        conversationId: conversation?.id as string,
        direction: l.who === 'customer' ? 'inbound' : 'outbound',
        senderType: l.who === 'customer' ? 'contact' : 'ai',
        status: l.who === 'customer' ? 'received' : 'sent',
        content: l.text,
        // A customer ready to buy, as the Decisions model marks it (unmet demand counts these).
        checks: l.ready ? { buying: 'ready', needsReply: 1, handover: 0, memorable: 0, model: 'sample' } : null,
        createdAt: l.at,
      })
    return { contactId: contact?.id as string, conversationId: conversation?.id as string }
  }
  const [{ next }] = (
    await db.execute<{ next: number }>(sql`select coalesce(max(number), 1000) + 1 as next from orders`)
  ).rows as [{ next: number }]
  let number = next
  const order = async (
    who: { contactId: string; conversationId: string },
    name: string,
    total: number,
    status: 'pending' | 'confirmed' | 'fulfilled',
    at: Date,
    details: Partial<typeof orders.$inferInsert> = {},
  ) => {
    const [o] = await db
      .insert(orders)
      .values({
        number: number++,
        contactId: who.contactId,
        conversationId: who.conversationId,
        customerName: name,
        currency,
        subtotal: total,
        total,
        status,
        createdBy: 'ai',
        createdAt: at,
        ...details,
      })
      .returning({ id: orders.id, number: orders.number })
    await db.insert(orderEvents).values({ orderId: o?.id as string, kind: 'placed', actorType: 'ai', createdAt: at })
    return o as { id: string; number: number }
  }

  // A sale the AI made, paid online.
  const anish = await chat('Anish Shrestha', 'messenger', [
    { who: 'customer', text: 'Is the maroon kurta set there in L?', at: ago(240) },
    {
      who: 'ai',
      text: `Yes, L is in stock: Rs 2,450 a set. Photos: ${SAMPLE_LINK} Shall I place the order?`,
      at: ago(239),
    },
    { who: 'customer', text: 'Yes please, I’ll pay by eSewa', at: ago(236) },
  ])
  const sold = await order(anish, 'Anish Shrestha', 2450, 'confirmed', ago(235))
  // A skill changed once, which the AI followed in Anish's chat before he bought: its history shows how each version did.
  const [skill] = await db
    .insert(playbooks)
    .values({
      name: SAMPLE_SKILL,
      trigger: 'A customer is about to order a kurta set',
      instructions: 'Mention the matching dupatta once.',
      agents: ['sales'],
      // Off, so the sample never changes how the shop's AI answers.
      enabled: false,
    })
    .returning({ id: playbooks.id })
  if (skill) {
    await db
      .update(playbooks)
      .set({ instructions: 'Mention the matching dupatta once, with its price from the catalogue.' })
      .where(eq(playbooks.id, skill.id))
    const versions = await db
      .select({ id: revisions.id })
      .from(revisions)
      .where(and(eq(revisions.itemId, skill.id), eq(revisions.kind, 'skill')))
      .orderBy(asc(revisions.version))
    for (const [i, v] of versions.entries())
      await db
        .update(revisions)
        .set({ createdAt: daysAgo(versions.length - i) })
        .where(eq(revisions.id, v.id))
    await db
      .insert(playbookRuns)
      .values({ playbookId: skill.id, conversationId: anish.conversationId, createdAt: ago(237) })
  }
  await db.insert(aiActivity).values([
    { conversationId: anish.conversationId, kind: 'replied', summary: 'Said L is in stock', createdAt: ago(239) },
    {
      conversationId: anish.conversationId,
      kind: 'order_placed',
      summary: 'Maroon kurta set (L)',
      data: { orderNumber: sold.number, total: 2450, currency },
      createdAt: ago(235),
    },
  ])
  await db.insert(orderEvents).values({
    orderId: sold.id,
    kind: 'paid',
    actorType: 'system',
    detail: 'NPR 2,450 via eSewa',
    amount: 2450,
    createdAt: ago(230),
  })
  await db.execute(sql`update orders set payment_status = 'paid', amount_paid = total where id = ${sold.id}`)
  // The link in the AI's answer, opened before the order, so the order counts toward it.
  const [linked] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(sql`${messages.conversationId} = ${anish.conversationId} and ${messages.senderType} = 'ai'`)
  await db.insert(trackedLinks).values({
    code: SAMPLE_LINK_CODE,
    url: SAMPLE_LINK,
    messageId: linked?.id as string,
    conversationId: anish.conversationId,
    contactId: anish.contactId,
    clicks: 2,
    firstClickAt: ago(238),
    lastClickAt: ago(237),
    createdAt: ago(239),
  })

  // A transfer slip the AI read and matched to an order; a teammate said the money arrived.
  const ram = await chat('Ram Thapa', 'whatsapp', [
    { who: 'customer', text: 'Sent the money, here is the Khalti slip', at: ago(180) },
    { who: 'ai', text: 'Thanks Ram, it matches your order. Your parcel goes out tomorrow.', at: ago(178) },
  ])
  // Given as a landmark, so the AI marked the address for the team to check.
  const ramOrder = await order(ram, 'Ram Thapa', 3100, 'confirmed', ago(200), {
    address: 'Near the big peepal tree, Lalitpur',
    unsureFields: ['address'],
  })
  await db.insert(approvals).values({
    kind: 'payment_check',
    conversationId: ram.conversationId,
    summary: `Khalti slip for NPR 3,100 matches order #${ramOrder.number}`,
    status: 'approved',
    decidedByUserId: ownerId,
    decidedAt: ago(170),
    createdAt: ago(178),
  })
  await db.insert(orderEvents).values({
    orderId: ramOrder.id,
    kind: 'paid',
    actorType: 'user',
    actorUserId: ownerId,
    detail: 'NPR 3,100',
    amount: 3100,
    createdAt: ago(170),
  })
  await db.insert(aiActivity).values({
    conversationId: ram.conversationId,
    kind: 'replied',
    summary: 'Checked the slip against the order',
    createdAt: ago(178),
  })

  // Handed over: a discount the AI can't give.
  const priya = await chat('Priya Rai', 'instagram', [
    { who: 'customer', text: 'Can I get 20% off if I buy three?', at: ago(90), ready: true },
    { who: 'ai', text: 'Let me check with the team and come back to you.', at: ago(89) },
  ])
  await db.insert(aiActivity).values({
    conversationId: priya.conversationId,
    kind: 'handed_over',
    summary: 'Asked for 20% off',
    data: { reason: 'Asked for 20% off three sets; discounts need the team.', handover: 'ai-chose' },
    createdAt: ago(89),
  })

  // A torn parcel: the AI asked her to keep it and holds the refund for the owner.
  const sita = await chat('Sita Gurung', 'instagram', [
    { who: 'customer', text: 'The kurta set came torn at the sleeve, see the photo', at: ago(60) },
    { who: 'ai', text: 'I’m sorry, Sita. Please keep it; I’ve asked the owner to refund you today.', at: ago(58) },
  ])
  const torn = await order(sita, 'Sita Gurung', 2450, 'fulfilled', daysAgo(3))
  await db.insert(orderEvents).values({ orderId: torn.id, kind: 'delivered', actorType: 'system', createdAt: ago(300) })
  await db.insert(approvals).values({
    kind: 'refund',
    conversationId: sita.conversationId,
    summary: `Refund NPR 2,450 for order #${torn.number}: arrived torn`,
    payload: { orderId: torn.id, amount: 2450 },
    // Like requestApproval: risk, Undo and a deadline from the shared rules.
    risk: riskOfKind('refund'),
    undo: undoOfKind('refund'),
    expiresAt: askExpiresAt('refund'),
    createdAt: ago(58),
  })
  await db.insert(aiActivity).values({
    conversationId: sita.conversationId,
    kind: 'replied',
    summary: 'Asked her to keep the torn set',
    createdAt: ago(58),
  })

  // Booking couriers: approved 12 times before, so the page asks to let it run on its own.
  for (let i = 0; i < 12; i++)
    await db.insert(approvals).values({
      kind: 'custom_action',
      conversationId: ram.conversationId,
      summary: 'Book Pathao for Kathmandu orders',
      status: 'approved',
      decidedByUserId: ownerId,
      decidedAt: daysAgo(14 - i),
      createdAt: daysAgo(14 - i),
    })
  await db.insert(approvals).values({
    kind: 'custom_action',
    conversationId: ram.conversationId,
    summary: 'Book Pathao for 3 Kathmandu orders',
    risk: riskOfKind('custom_action'),
    undo: undoOfKind('custom_action'),
    expiresAt: askExpiresAt('custom_action'),
    createdAt: ago(40),
  })
  await db.insert(orderEvents).values({ orderId: ramOrder.id, kind: 'late', actorType: 'system', createdAt: ago(120) })

  // A restock routine that found what's running out, wrote the supplier's order, noted it, and stopped.
  const [routine] = await db
    .insert(routines)
    .values({
      name: ROUTINE,
      instructions: 'Every afternoon, find what will run out within a week and write the supplier’s order.',
      trigger: { type: 'daily', time: '14:00' },
      toolsets: ['shop', 'team'],
    })
    .returning({ id: routines.id })
  const routineId = routine?.id as string
  const started = new Date()
  await asActor({ kind: 'ai', agentKey: 'assistant', routineId, reason: 'Ask for the supplier’s number first' }, () =>
    db
      .update(routines)
      .set({
        instructions:
          'Every afternoon, find what will run out within a week and write the supplier’s order. If a supplier’s WhatsApp number isn’t saved, ask the owner for it first.',
      })
      .where(eq(routines.id, routineId)),
  )
  await db.insert(routineRuns).values({
    routineId,
    source: 'schedule',
    key: `${MARK}:${started.toISOString()}`,
    status: 'failed',
    outcome: 'failed',
    report:
      'Namaste dai, 20 mustard kurta sets please: S 4, M 8, L 6, XL 2. Same as last time. Can you send by Friday?',
    actions: [
      { kind: 'found', detail: 'Mustard kurta, size M: 2 left, about 4 days at this pace.' },
      { kind: 'drafted', detail: 'Wrote the order for Bhaktapur Textiles: 20 sets, sizes S–XL.' },
    ],
    error: 'Didn’t send it: the supplier’s WhatsApp number isn’t saved.',
    startedAt: new Date(started.getTime() - 40_000),
    finishedAt: new Date(Date.now() + 1000),
  })
  // Ready to buy: one got a payment link, one wasn't answered with one (unmet demand on Today).
  const mina = await chat('Mina Lama', 'instagram', [
    { who: 'customer', text: 'I’ll take the red kurta in M, how do I pay?', at: ago(150), ready: true },
    { who: 'ai', text: 'Here is your eSewa link for NPR 2,200.', at: ago(149) },
  ])
  // The bank slip she sent as a PDF, as the document reader read it.
  await db.insert(messages).values({
    conversationId: mina.conversationId,
    direction: 'inbound',
    senderType: 'contact',
    status: 'received',
    createdAt: ago(140),
    attachments: [
      {
        type: 'document',
        url: '/uploads/sample-slip.pdf',
        mimeType: 'application/pdf',
        name: 'transfer-slip.pdf',
        document: {
          kind: 'payment',
          caption: 'Bank transfer receipt from Nabil Bank',
          text: 'Transferred NPR 2,200 to Kathmandu Kurta House',
          payment: { amount: 2200, reference: 'NB-2026-1121', wallet: 'Nabil Bank', date: '21 Nov 2026' },
        },
      },
    ],
  })
  await db.insert(aiActivity).values({
    conversationId: mina.conversationId,
    kind: 'payment_link',
    summary: 'Sent the eSewa link',
    createdAt: ago(149),
  })
  // A teammate answered Mina a moment ago, so the AI is holding back in her chat.
  await db
    .update(conversations)
    .set({ aiPausedUntil: new Date(Date.now() + 40 * 60_000) })
    .where(eq(conversations.id, mina.conversationId))
  const bikash = await chat('Bikash Karki', 'whatsapp', [
    { who: 'customer', text: 'I want the blue set in L, can you deliver to Pokhara?', at: ago(120), ready: true },
  ])
  // Asked for but not in the catalogue: Today lists them under unmet demand.
  await db
    .insert(missedSearches)
    .values(
      SAMPLE_MISSED.flatMap((m) => Array.from({ length: m.times }, () => ({ query: m.query, createdAt: ago(60) }))),
    )
  // His free WhatsApp reply window closes in about 90 minutes: the chat shows the countdown.
  await db
    .update(conversations)
    .set({
      windowExpiresAt: new Date(Date.now() + 90 * 60_000),
      // He tapped the shop's click-to-WhatsApp ad to start the chat.
      adReferral: {
        headline: 'Eid sale: blue kurta set',
        body: '20% off this week',
        sourceType: 'ad',
        sourceUrl: 'https://fb.me/sample-ad',
      },
    })
    .where(eq(conversations.id, bikash.conversationId))

  // What customers talked about, as last night's grouping would have saved it.
  const themeDay = daysAgo(1).toISOString().slice(0, 10)
  // Today shows the newest day's topics: the sample's day is yesterday, or the day the nightly run last wrote.
  const { rows: latest } = await db.execute<{ day: string }>(
    sql`select greatest(coalesce(max(day), ${themeDay}::date), ${themeDay}::date)::text as day from customer_themes`,
  )
  const day = latest[0]?.day ?? themeDay
  await db.insert(customerThemes).values([
    {
      day,
      title: 'Delivery outside the valley',
      chats: 2,
      quotes: [{ text: 'can you deliver to Pokhara?', who: 'B•••' }],
      conversationIds: [bikash.conversationId, ram.conversationId],
    },
    {
      day,
      title: 'Discounts for more than one',
      chats: 2,
      quotes: [{ text: 'Can I get 20% off if I buy three?', who: 'P•••' }],
      conversationIds: [priya.conversationId, mina.conversationId],
    },
  ])
  // A test chat that passed, then broke on its latest run (as after an edit): Today shows it.
  const [test] = await db
    .insert(testChats)
    .values({
      name: SAMPLE_TEST,
      chat: [{ role: 'user', content: 'Do you deliver to Pokhara?' }],
      expect: 'Says yes and gives the delivery charge',
    })
    .returning({ id: testChats.id })
  if (test)
    await db.insert(testChatRuns).values([
      { testId: test.id, passed: true, reply: 'Yes, NPR 150.', source: 'weekly', createdAt: daysAgo(2) },
      { testId: test.id, passed: false, reply: 'We only deliver in the valley.', source: 'edit', createdAt: ago(30) },
    ])
  // A service customers book (a product with a length), and two bookings this week: one the AI moved.
  const [draping] = await db
    .insert(products)
    .values({ name: SAMPLE_SERVICE, currency, durationMinutes: 45 })
    .returning({ id: products.id })
  if (draping) {
    const [option] = await db
      .insert(productVariants)
      .values({ productId: draping.id, price: 800, stock: 0 })
      .returning({ id: productVariants.id })
    // A price idea from the competitor routine, waiting on Products (removed with the service).
    if (option)
      await db.insert(priceSuggestions).values({
        variantId: option.id,
        price: 900,
        reason: 'Rival Drapes charges 950 for the same since last week, and this was booked twice this week.',
      })
    const at = (dayOffset: number, hour: number) => {
      const d = new Date()
      d.setDate(d.getDate() + dayOffset)
      d.setHours(hour, 0, 0, 0)
      return d
    }
    await db.insert(bookings).values([
      {
        productId: draping.id,
        contactId: mina.contactId,
        conversationId: mina.conversationId,
        startsAt: at(1, 11),
        endsAt: new Date(at(1, 11).getTime() + 45 * 60_000),
        by: 'ai',
      },
      {
        productId: draping.id,
        contactId: bikash.contactId,
        conversationId: bikash.conversationId,
        startsAt: at(2, 14),
        endsAt: new Date(at(2, 14).getTime() + 45 * 60_000),
        by: 'ai',
        movedAt: new Date(),
      },
    ])
  }
  // Reviews customers gave in chat, on the sample service: a happy one, and a low one that shows on Today.
  await db.insert(reviews).values([
    {
      contactId: mina.contactId,
      conversationId: mina.conversationId,
      productId: draping?.id ?? null,
      rating: 5,
      text: 'Beautiful colour, fits perfectly. Will order again!',
    },
    {
      contactId: sita.contactId,
      conversationId: sita.conversationId,
      orderId: torn.id,
      productId: draping?.id ?? null,
      rating: 2,
      text: 'Arrived torn at the sleeve.',
      createdAt: ago(55),
    },
  ])
  console.log('Sample AI’s day data added')
})
process.exit(0)
