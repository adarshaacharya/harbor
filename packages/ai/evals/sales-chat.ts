/**
 * Made-up chats for the sales evals: a customer and chat in the dev shop, the sales agent's draft reply to them
 * (the reply-test agent: nothing is sent), and clean-up afterwards. Each eval's task seeds what its case needs with
 * `seeds()`, talks with `talk()`, then looks up what changed.
 */

import {
  contacts,
  conversations,
  eq,
  getDb,
  inArray,
  inboxes,
  messages,
  or,
  orderItems,
  orders,
  playbooks,
  products,
  productVariants,
  shopEvents,
  sql,
} from '@harbor/db'
import { RequestContext } from '@mastra/core/request-context'
import { getMastra } from '../src/index.ts'
import type { ReplyCards } from '../src/tools.ts'

export const db = getDb()

/** The dev shop with a chat model set up: the evals run in it. */
export async function evalShop() {
  const { rows } = await db.execute<{ id: string }>(
    sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
  )
  const id = rows[0]?.id
  if (!id) throw new Error('No shop has a chat model set up')
  return id
}

export type Turn = { role: 'user'; content: string } | { role: 'assistant'; content: string }
export type Chat = { contactId: string; conversationId: string }
export type Skill = { name: string; trigger: string; instructions: string }

const one = <T>(rows: T[]) => {
  const [row] = rows
  if (!row) throw new Error('Insert returned nothing')
  return row
}

/** The next free order number in the shop. */
export async function nextOrderNumber() {
  const [{ next = 1 } = {}] = await db
    .select({ next: sql<number>`coalesce(max(${orders.number}), 1000) + 1` })
    .from(orders)
  return next
}

/** What a case adds to the shop, and its removal (in a `finally`). */
export function seeds() {
  const made = {
    contacts: [] as string[],
    conversations: [] as string[],
    orders: [] as string[],
    products: [] as string[],
    skills: [] as string[],
  }
  return {
    made,
    async contact(name: string) {
      const { id } = one(await db.insert(contacts).values({ name }).returning({ id: contacts.id }))
      made.contacts.push(id)
      return id
    },
    /** A chat with a new customer, or with `contactId`. */
    async chat(name: string, contactId?: string): Promise<Chat> {
      const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
      if (!inbox) throw new Error('The dev shop needs one inbox')
      const contact = contactId ?? (await this.contact(name))
      const { id } = one(
        await db
          .insert(conversations)
          .values({ inboxId: inbox.id, contactId: contact })
          .returning({ id: conversations.id }),
      )
      made.conversations.push(id)
      return { contactId: contact, conversationId: id }
    },
    /** A skill for the sales agent, on. */
    async skill(s: Skill) {
      const { id } = one(
        await db
          .insert(playbooks)
          .values({ ...s, enabled: true, agents: ['sales'] })
          .returning({ id: playbooks.id }),
      )
      made.skills.push(id)
      return id
    },
    /** A product with one option. */
    async product(
      name: string,
      option: { label: string; price: number; stock: number; costPrice?: number },
      currency?: string,
    ) {
      const { id } = one(
        await db
          .insert(products)
          .values({ name, ...(currency ? { currency } : {}) })
          .returning({ id: products.id }),
      )
      made.products.push(id)
      const variant = one(
        await db
          .insert(productVariants)
          .values({ productId: id, ...option })
          .returning({ id: productVariants.id }),
      )
      return { productId: id, variantId: variant.id }
    },
    /** An order with one line; its number is the next free one. */
    async order(
      values: Omit<typeof orders.$inferInsert, 'number' | 'shopId'>,
      line: Omit<typeof orderItems.$inferInsert, 'orderId' | 'shopId'>,
    ) {
      const o = one(
        await db
          .insert(orders)
          .values({ number: await nextOrderNumber(), ...values })
          .returning({ id: orders.id, number: orders.number }),
      )
      made.orders.push(o.id)
      const item = one(
        await db
          .insert(orderItems)
          .values({ orderId: o.id, ...line })
          .returning({ id: orderItems.id }),
      )
      return { ...o, lineId: item.id }
    },
    async cleanup() {
      const subjects = [...made.conversations, ...made.orders]
      if (subjects.length) await db.delete(shopEvents).where(inArray(shopEvents.subjectId, subjects))
      if (made.conversations.length) await db.delete(conversations).where(inArray(conversations.id, made.conversations))
      if (made.orders.length || made.contacts.length)
        await db
          .delete(orders)
          .where(
            or(
              made.orders.length ? inArray(orders.id, made.orders) : undefined,
              made.contacts.length ? inArray(orders.contactId, made.contacts) : undefined,
            ),
          )
      if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
      if (made.products.length) await db.delete(products).where(inArray(products.id, made.products))
      if (made.skills.length) await db.delete(playbooks).where(inArray(playbooks.id, made.skills))
    },
  }
}

/** The shop's own skills switched off (the eval tests the default or its own rules); returns how to switch them back. */
export async function shopSkillsOff() {
  const on = (await db.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.enabled, true))).map((p) => p.id)
  if (on.length) await db.update(playbooks).set({ enabled: false }).where(inArray(playbooks.id, on))
  return async () => {
    if (on.length) await db.update(playbooks).set({ enabled: true }).where(inArray(playbooks.id, on))
  }
}

export type DraftOptions = {
  /** The chat it answers; none for a reply with no customer (a policy question). */
  chat?: Chat
  /** Test mode: what the tools plan isn't saved (a follow-up, a payment link). */
  test?: boolean
  /** A note the worker adds to the turn (the checks' signals). */
  context?: string
  /** When a check stops a reply, report why and its last draft as the reply (else it is empty). */
  showStopped?: boolean
}

/** One draft reply from the sales agent to this chat so far: its text, the tools it called, the photos and cards it picked. */
/** Saves the turns the chat doesn't have yet (all of `turns` when `append`). */
async function saveTurns(conversationId: string, turns: Turn[], append = false) {
  const [{ n = 0 } = {}] = append
    ? [{ n: 0 }]
    : await db
        .select({ n: sql<number>`count(*)::int` })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
  const fresh = turns.slice(n).filter((t) => t.content)
  if (!fresh.length) return
  await db.insert(messages).values(
    fresh.map((t) => ({
      conversationId,
      direction: t.role === 'user' ? ('inbound' as const) : ('outbound' as const),
      senderType: t.role === 'user' ? ('contact' as const) : ('ai' as const),
      content: t.content,
      status: 'sent' as const,
    })),
  )
}

export async function salesDraft(history: Turn[], opts: DraftOptions = {}) {
  const photos: string[] = []
  const cards: ReplyCards = {}
  const rc = new RequestContext()
  if (opts.chat) {
    rc.set('conversationId', opts.chat.conversationId)
    rc.set('contactId', opts.chat.contactId)
  }
  rc.set('photos', photos)
  rc.set('cards', cards)
  if (opts.test) rc.set('test', true)
  // The chat so far is saved as a live one is, so tools that read it (a customer's yes) see it.
  if (opts.chat) await saveTurns(opts.chat.conversationId, history)
  const result = await getMastra()
    .getAgentById('sales-draft')
    .generate(history, {
      requestContext: rc,
      ...(opts.context ? { context: [{ role: 'user' as const, content: opts.context }] } : {}),
    })
  if (opts.chat && result.text)
    await saveTurns(opts.chat.conversationId, [{ role: 'assistant', content: result.text }], true)
  const calls = result.steps.flatMap((s) =>
    s.toolCalls.map((t) => (t as { payload?: { toolName?: string; args?: Record<string, unknown> } }).payload ?? {}),
  )
  return {
    text: result.text,
    /** Why there is no reply, with the last draft, when a check stopped it. */
    stopped: result.text
      ? undefined
      : `[no reply: ${result.tripwire?.reason ?? result.finishReason} | draft: ${result.steps
          .map((s) => s.text)
          .filter(Boolean)
          .at(-1)}]`,
    calls: calls.map((c) => ({ name: c.toolName ?? '', args: c.args ?? {} })),
    photos,
    cards: Object.values(cards),
  }
}

/**
 * The customer says each of `turns` in order, the agent answering each (its real reply goes into the history), until
 * `done` says the chat got where it was going. Returns every reply, the tools called, and each turn's photos and cards.
 */
export async function talk(turns: string[], opts: DraftOptions = {}, done?: () => Promise<boolean>) {
  const history: Turn[] = []
  const replies: string[] = []
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const photos: string[][] = []
  const cards: Awaited<ReturnType<typeof salesDraft>>['cards'][] = []
  for (const said of turns) {
    history.push({ role: 'user', content: said })
    const r = await salesDraft(history, opts)
    replies.push(r.text || (opts.showStopped ? (r.stopped ?? '') : ''))
    calls.push(...r.calls)
    photos.push(r.photos)
    cards.push(r.cards)
    if (await done?.()) break
    history.push({ role: 'assistant', content: r.text })
  }
  return { replies, calls, tools: calls.map((c) => c.name), photos, cards }
}

/** Whether the chat went to the team: the AI is off on it, or the agent called the handover tool. */
export async function handedOver(conversationId: string, tools: string[]) {
  const [c] = await db
    .select({ ai: conversations.aiEnabled })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
  return c?.ai === false || tools.some((t) => /hand.?over/i.test(t))
}

/** `{order}`, `{phone}`… in a case's words, filled in for this run. */
export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all))
