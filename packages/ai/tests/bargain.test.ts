/**
 * Bargaining, the part code keeps: the floor is worked out from the shop's limits; the offer-price tool approves or
 * refuses against it, never says where it is, and stops guessing after a few refusals; an order in the chat uses
 * the approved price. (How the agent bargains, steered by the shop's skill, is the `bargain` eval.)
 */

import {
  aiSettings,
  bargainFloor,
  clearAiSettingsCache,
  contacts,
  conversations,
  eq,
  getDb,
  inboxes,
  orders,
  placeOrder,
  products,
  productVariants,
} from '@harbor/db'
import { DEFAULT_PERMISSIONS } from '@harbor/shared'
import type { RequestContext } from '@mastra/core/request-context'
import { RequestContext as Context } from '@mastra/core/request-context'
import { describe, expect, it } from 'vitest'
import { offerPriceTool } from '../src/tools.ts'
import { inDevShop } from './shop.ts'

describe('the floor', () => {
  it('is the higher of the largest discount and cost plus margin', () => {
    expect(bargainFloor({ price: 5000, cost: 4000, maxDiscountPercent: 15, minMarginPercent: 10 })).toBe(4400)
  })
  it('is set by the largest discount without a cost price', () => {
    expect(bargainFloor({ price: 5000, cost: null, maxDiscountPercent: 15, minMarginPercent: 10 })).toBe(4250)
  })
  it('leaves no room when the cost is above the price', () => {
    expect(bargainFloor({ price: 5000, cost: 5200, maxDiscountPercent: 15, minMarginPercent: 0 })).toBe(5000)
  })
})

type Offer = { ok: boolean; price?: string; note: string }

/**
 * A jacket at 5,000 (cost 4,000) with the shop's limits at 15% off and 10% margin, so the floor is 4,400; `fn` gets
 * fresh chats with one customer, a way to offer a price in a chat, and to place an order of two there.
 */
function withJacket(
  fn: (t: {
    chat: () => Promise<{ id: string; rc: RequestContext }>
    offer: (rc: RequestContext, price: number) => Promise<Offer>
    place: (conversationId: string) => ReturnType<typeof placeOrder>
  }) => Promise<void>,
) {
  return inDevShop(async () => {
    const db = getDb()
    const [settings] = await db.select({ permissions: aiSettings.permissions }).from(aiSettings).limit(1)
    const saved = settings?.permissions ?? null
    const base = { ...DEFAULT_PERMISSIONS, ...saved }
    await db.update(aiSettings).set({
      permissions: {
        ...base,
        guardrails: {
          ...DEFAULT_PERMISSIONS.guardrails,
          ...base.guardrails,
          discountMaxPercent: 15,
          minMarginPercent: 10,
          discountMinOrder: 0,
        },
      },
    })
    clearAiSettingsCache()
    const [product] = await db
      .insert(products)
      .values({ name: 'Test Bargain Jacket', currency: 'NPR', description: 'Wool jacket' })
      .returning({ id: products.id })
    const [contact] = await db.insert(contacts).values({ name: 'Test haggler' }).returning({ id: contacts.id })
    try {
      if (!product || !contact) throw new Error('No product or contact')
      const [variant] = await db
        .insert(productVariants)
        .values({ productId: product.id, label: 'M', price: 5000, costPrice: 4000, stock: 5 })
        .returning({ id: productVariants.id })
      const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
      if (!variant || !inbox) throw new Error('No variant or inbox')
      await fn({
        chat: async () => {
          const [c] = await db
            .insert(conversations)
            .values({ inboxId: inbox.id, contactId: contact.id })
            .returning({ id: conversations.id })
          if (!c) throw new Error('No chat')
          const rc = new Context()
          rc.set('conversationId', c.id)
          rc.set('contactId', contact.id)
          rc.set('photos', [])
          return { id: c.id, rc }
        },
        offer: (rc, price) =>
          offerPriceTool.execute?.({ variantId: variant.id, price, quantity: 1 }, {
            requestContext: rc,
          } as never) as Promise<Offer>,
        place: (conversationId) =>
          placeOrder(db, {
            items: [{ variantId: variant.id, quantity: 2 }],
            contactId: contact.id,
            conversationId,
            createdBy: 'ai',
            customerName: 'Test haggler',
            phone: '9800000099',
            address: 'Lalitpur',
          }),
      })
    } finally {
      if (contact) {
        await db.delete(orders).where(eq(orders.contactId, contact.id))
        await db.delete(conversations).where(eq(conversations.contactId, contact.id))
        await db.delete(contacts).where(eq(contacts.id, contact.id))
      }
      if (product) await db.delete(products).where(eq(products.id, product.id))
      await db.update(aiSettings).set({ permissions: saved })
      clearAiSettingsCache()
    }
  })
}

describe('the offer-price tool', () => {
  it('approves a price above the floor, and an order in that chat uses it', () =>
    withJacket(async ({ chat, offer, place }) => {
      const a = await chat()
      const fine = await offer(a.rc, 4700)
      expect(fine).toMatchObject({ ok: true, price: 'NPR 4,700' })
      const order = await place(a.id)
      expect(order.lines[0]?.unitPrice).toBe(4700)
      expect(order.total).toBe(9400)
    }))

  it('never backs up: a higher price later keeps the earlier one', () =>
    withJacket(async ({ chat, offer }) => {
      const { rc } = await chat()
      await offer(rc, 4700)
      expect((await offer(rc, 4900)).price).toBe('NPR 4,700')
    }))

  it('refuses below the floor with no hint of where it is, and the order keeps the approved price', () =>
    withJacket(async ({ chat, offer, place }) => {
      const a = await chat()
      await offer(a.rc, 4700)
      const under = await offer(a.rc, 4300)
      expect(under.ok).toBe(false)
      expect(under.note).not.toMatch(/4[,.]?4\d\d|cost|margin|floor/i)
      expect((await place(a.id)).lines[0]?.unitPrice).toBe(4700)
    }))

  it('tells the agent to hold after 3 refusals, and still allows exactly the floor', () =>
    withJacket(async ({ chat, offer }) => {
      const { rc } = await chat()
      const tries = []
      for (const price of [3000, 3500, 4000]) tries.push(await offer(rc, price))
      expect(tries.every((t) => !t.ok)).toBe(true)
      expect(tries.at(-1)?.note).toMatch(/do not try lower again/i)
      expect(await offer(rc, 4400)).toMatchObject({ ok: true, price: 'NPR 4,400' })
    }))

  it('refuses a price at or above the list price, and a chat that didn’t bargain pays the catalogue price', () =>
    withJacket(async ({ chat, offer, place }) => {
      const c = await chat()
      expect((await offer(c.rc, 5000)).ok).toBe(false)
      expect((await place(c.id)).lines[0]?.unitPrice).toBe(5000)
    }))
})
