import {
  ConnectorProblem,
  findStoreOrder,
  refreshStoreStock,
  storeCheckout,
  storeCoupon,
  storeDeliveryZones,
} from '@harbor/connectors'
import {
  addChatLabels,
  addShopEvent,
  alertIfAiFailing,
  and,
  askOrderAdvance,
  askPointsUse,
  autoAssign,
  bargainFloor,
  bundlesFor,
  checkDiscountCode,
  checkOrder,
  contacts,
  conversations,
  type Db,
  eq,
  findProducts,
  getAiSettings,
  getDb,
  getPermissions,
  getProduct,
  getWorkspace,
  goals,
  goesWith,
  ilike,
  inArray,
  invoiceToken,
  isNull,
  isShopMember,
  labels,
  listOrders,
  logAiActivity,
  mergeCustomerProfile,
  messages,
  noteGap,
  noteMissedSearch,
  noteSearchReasons,
  notifyTeam,
  notifyUsers,
  OFFER_HOURS,
  ORDER_CHECK_LIMITS,
  OrderError,
  openOffers,
  or,
  orderChecks,
  orders,
  ordersForChat,
  PointsError,
  PRODUCT_SORTS,
  placeOrder,
  pointsFor,
  priceOffers,
  products,
  productVariants,
  quotableReviews,
  recordProductSearch,
  referralCodeFor,
  requestApproval,
  returns,
  searchKnowledge,
  sql,
  stampsFor,
  users,
} from '@harbor/db'
import { publicUrl } from '@harbor/env'
import { log } from '@harbor/log'
import { PaymentError } from '@harbor/payments'
import { advanceRule, paymentOptions } from '@harbor/payments/service'
import {
  cashToCollect,
  describePaymentMethod,
  formatMoney,
  type HandoverKind,
  MAX_MESSAGE_IMAGES,
  ORDER_FIELDS,
  type ProductCard,
  phoneProblem,
  productMustHaves,
  variantOptions,
} from '@harbor/shared'
import { publicLink } from '@harbor/storage'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { embedQuery } from './embeddings.ts'
import { beginFollowUp, endFollowUp } from './follow-ups/run.ts'
import { searchPastChats } from './memory.ts'
import { closeReturn, releaseHold } from './returns.ts'
import { ruleInput } from './rule-input.ts'
import { runOnce } from './run-once.ts'

/** Request-context keys the worker sets before each agent run. */
export type AgentContext = { conversationId: string; contactId: string }

/** Photos the agent picked during a run; they go out with its reply. */
export type ReplyPhotos = string[]

/** Photos the agent sent as product cards, by photo: channels that can show a card add its name, price and button. */
export type ReplyCards = Record<string, ProductCard>

/**
 * The reply's photos and product cards, which the tools fill in and the caller sends with the text. A caller that
 * gave none (Studio, an experiment) gets fresh ones on its request context, so the tools work the same.
 */
export function replyOutbox(
  requestContext: { get(key: string): unknown; set?(key: string, value: unknown): void } | undefined,
) {
  if (requestContext && !requestContext.get('photos')) requestContext.set?.('photos', [])
  if (requestContext && !requestContext.get('cards')) requestContext.set?.('cards', {})
  return {
    photos: (requestContext?.get('photos') ?? []) as ReplyPhotos,
    cards: (requestContext?.get('cards') ?? {}) as ReplyCards,
  }
}

type ToolContext = { requestContext?: { get(key: string): unknown } }

function fromContext(context: ToolContext, key: 'conversationId' | 'contactId') {
  const id = context.requestContext?.get(key)
  if (typeof id !== 'string') throw new Error(`${key} missing from request context`)
  return id
}

const conversationIdFrom = (context: ToolContext) => fromContext(context, 'conversationId')

/** Playground runs: tools that would change data report success without touching anything. */
const isTest = (context: ToolContext) => context.requestContext?.get('test') === true

export async function addLabel(conversationId: string, label: string) {
  // New labels the AI invents show up in label settings, where the team can recolour or merge them.
  await getDb().insert(labels).values({ name: label, createdBy: 'ai' }).onConflictDoNothing()
  await addChatLabels(getDb(), conversationId, [label])
}

export const addLabelTool = createTool({
  id: 'add-label',
  outputValidation: 'warn',
  description:
    'Add a short label to the customer in this chat, e.g. "lead", "wholesale", "complaint", "price-question".',
  inputSchema: z.object({
    label: z.string().min(1).max(40).describe('Lowercase label, words joined by hyphens'),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async ({ label }, context) => {
    if (isTest(context)) return { ok: true }
    await addLabel(conversationIdFrom(context), label)
    return { ok: true }
  },
})

/**
 * The general question the shop's details, knowledge and catalogue didn't answer, given when the AI hands over or asks
 * the team because it didn't know (Rep AI's "Missing information"): it goes on the owner's list to answer once.
 */
export const missingField = z
  .string()
  .min(5)
  .max(200)
  .optional()
  .describe(
    'Only when you are doing this because the shop’s details, knowledge and products don’t answer a question with one ' +
      'answer for every customer (a fact or policy, e.g. "Do you deliver to Dharan?", "Is the Blue Kurta cotton?"): ' +
      'that question, short, in the language of the shop’s instructions, without the customer’s name or details. Leave ' +
      'it out for anything about their own order, payment or delivery, a price or discount to decide, or when they ' +
      'just want a person.',
  )

/** Puts the question the AI couldn't answer on the owner's list; never fails the tool that gave it. */
export async function noteMissing(context: ToolContext, missing: string | undefined) {
  const conversationId = context.requestContext?.get('conversationId')
  if (!missing || typeof conversationId !== 'string' || isTest(context)) return
  await noteGap(getDb(), { conversationId, question: missing }).catch((err) => log.warn('[ai] note gap', err))
}

export const handoverTool = createTool({
  id: 'handover-to-human',
  outputValidation: 'warn',
  description:
    'Hand the conversation to a human teammate. Use when the customer asks for a person, is upset, ' +
    'or when you cannot answer confidently. Stops AI replies on this conversation.',
  inputSchema: z.object({
    reason: z.string().max(300).describe('Why a human is needed, shown to the teammate'),
    missing: missingField,
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: runOnce('handover-to-human', async ({ reason, missing }, context) => {
    if (isTest(context)) return { ok: true }
    await handOver(getDb(), conversationIdFrom(context), 'ai-chose', reason)
    await noteMissing(context, missing)
    return { ok: true }
  }),
})

/**
 * Stops AI replies in a chat and gives it to a person. Unassigned chats go to the next online teammate when the
 * shop auto-assigns; the assignee hears about it, and with nobody assigned the whole team does.
 */
export async function handOver(db: Db, conversationId: string, kind: HandoverKind, reason: string) {
  const [conversation] = await db
    .update(conversations)
    .set({ aiEnabled: false, status: 'pending' })
    .where(eq(conversations.id, conversationId))
    .returning({ assigneeUserId: conversations.assigneeUserId })
  const { autoAssign: mode } = await getWorkspace(db)
  const assigned =
    conversation?.assigneeUserId ??
    (mode !== 'off' ? (await autoAssign(db, conversationId, { notify: false }))?.id : undefined)
  const notice = { kind: 'handover', conversationId, actorType: 'ai', body: reason } as const
  if (assigned) await notifyUsers(db, [assigned], notice)
  else await notifyTeam(db, notice)
  // Kept as a chat event with its kind, for quality checks and reports.
  await addShopEvent(db, {
    type: 'chat.handover',
    subjectId: conversationId,
    summary: reason,
    data: { handover: kind },
  })
  await logAiActivity(db, { conversationId, kind: 'handed_over', summary: reason, data: { handover: kind, reason } })
  // A note for whoever takes it, written in the background so the handover itself never waits.
  void noteHandover(db, conversationId).catch((err) => log.warn('[ai] handover note', err))
  // The AI itself failing (not one chat) again and again: the owners hear about it.
  if (kind === 'ai-error') await alertIfAiFailing(db).catch((err) => log.warn('[ai] failing alert', err))
  log.info(`[ai] handover (${kind}) on ${conversationId}: ${reason}`)
}

export const searchProductsTool = createTool({
  id: 'search-products',
  description:
    'Search the product catalogue, by words and by meaning. Put what the customer must have in the fields (their ' +
    'budget as maxPrice, size or colour as options, a kind of product as category): only products meeting all of ' +
    'them come back, with only the variants that do. Put the rest (occasion, style, feel) in the query; it ranks. ' +
    "Returns each product with its variants' price and stock, how many were left at each step, and, when nothing " +
    'fits, which must-have emptied it and the nearest. Always call this before mentioning any price or availability.',
  inputSchema: productMustHaves.extend({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe('What the customer wants beyond the must-haves, e.g. "festive kurta for a wedding, maroon or gold"'),
    sort: z
      .enum(PRODUCT_SORTS)
      .optional()
      .describe('best match (default), newest, best-selling, price-low or price-high: as the shop’s picking rules say'),
    exclude: z.array(z.string()).max(20).optional().describe('productIds already shown, for "show me more"'),
  }),
  outputSchema: z.object({
    funnel: z
      .object({ active: z.number(), matched: z.number(), fit: z.number(), shown: z.number() })
      .describe('Products left at each step: all active, matching, meeting every must-have, shown'),
    missed: z
      .string()
      .nullable()
      .describe(
        'When nothing fits, which must-have emptied it and the nearest; when the closest match was left out, why. Say it plainly, never stretch a must-have',
      ),
    results: z.array(
      z.object({
        productId: z.string(),
        name: z.string(),
        description: z.string().nullable(),
        currency: z.string(),
        rating: z.string().nullable().describe('From the online store’s reviews; mention only as given'),
        photos: z.number().describe('How many photos send-product-photos can send'),
        reviews: z
          .array(z.object({ stars: z.number(), said: z.string() }))
          .describe('Real customers’ words about it; quote only these, never make one up'),
        booking: z
          .string()
          .nullable()
          .describe('Set for a service: how long it takes; book a time with find-booking-times, stock doesn’t apply'),
        preorder: z
          .string()
          .nullable()
          .describe('Set when it can be ordered out of stock: say when it would be ready; place-order takes it'),
        goesWith: z
          .array(z.object({ productId: z.string(), name: z.string(), why: z.string() }))
          .describe('What goes well with it: the shop’s picks, or what its customers bought with it'),
        looks: z.string().nullable().describe('What its photo shows, to compare with a photo the customer sent'),
        details: z
          .record(z.string(), z.string())
          .describe('What it is, by name (Fabric, Fit, Care…): the shop’s own facts, use them when comparing'),
        bundles: z
          .array(z.object({ code: z.string(), off: z.string(), with: z.array(z.string()) }))
          .describe('Codes that take something off when it is bought with these other products: offer them'),
        variants: z.array(
          z.object({
            variantId: z.string(),
            label: z.string(),
            price: z.number(),
            inStock: z.boolean(),
            stock: z.number(),
            options: z
              .record(z.string(), z.string())
              .optional()
              .describe(
                'Its options by name, e.g. { Colour: "Red", Size: "L" }: match what the customer asks by these',
              ),
          }),
        ),
      }),
    ),
  }),
  execute: async ({ query, sort, exclude, ...must }, context) => {
    const db = getDb()
    const search = await findProducts(db, { query, must, sort, exclude, near: await embedQuery(db, query) })
    const found = search.products
    const conversationId = context?.requestContext?.get('conversationId') as string | undefined
    // Kept for the Product finder's page (not from tests and practice chats); nothing found is also demand the
    // catalogue doesn't meet yet, for Today.
    if (!isTest(context)) {
      const agentKey = (context?.requestContext?.get('agentKey') as string | undefined) ?? 'sales'
      await recordProductSearch(db, { conversationId, agentKey, query, must, found: search })
      if (!found.length) await noteMissedSearch(db, query, conversationId)
    }
    const quotes = await Promise.all(found.map((p) => quotableReviews(getDb(), p.id)))
    const pairs = await goesWith(
      getDb(),
      found.map((p) => p.id),
    )
    const bundles = await bundlesFor(
      db,
      found.map((p) => p.id),
    )
    return {
      funnel: search.funnel,
      missed: search.missed,
      results: found.map((p, i) => ({
        productId: p.id,
        name: p.name,
        description: p.description,
        currency: p.currency,
        rating: p.ratingCount
          ? `${p.rating} out of 5 from ${p.ratingCount} review${p.ratingCount === 1 ? '' : 's'}`
          : null,
        photos: p.images.length,
        reviews: (quotes[i] ?? []).map((r) => ({ stars: r.rating, said: r.text ?? '' })),
        // Not the products already found: the AI has those.
        goesWith: (pairs.get(p.id) ?? []).filter((g) => !found.some((f) => f.id === g.productId)),
        looks: p.looks ?? null,
        details: p.details ?? {},
        bundles: bundles.get(p.id) ?? [],
        booking: p.durationMinutes ? `A ${p.durationMinutes}-minute service customers book a time for` : null,
        preorder: p.preorderDays
          ? `Can be ordered when out of stock: ready about ${p.preorderDays} days after ordering${
              p.preorderDeposit === 100
                ? ', paid in full first'
                : p.preorderDeposit
                  ? `, with ${p.preorderDeposit}% paid first as a deposit`
                  : ''
            }`
          : null,
        variants: p.variants.map((v) => ({
          variantId: v.id,
          label: v.label,
          price: v.price,
          // On sale: the price it was before, which the AI may mention ("was 1,200, now 900").
          ...(v.compareAtPrice ? { wasPrice: v.compareAtPrice } : {}),
          // A service has no stock to run out of.
          inStock: Boolean(p.durationMinutes) || v.stock > 0,
          stock: v.stock,
          ...(p.optionNames.length ? { options: variantOptions(p.optionNames, v.label) } : {}),
        })),
      })),
    }
  },
})

export const sendProductPhotosTool = createTool({
  id: 'send-product-photos',
  description:
    'Attach photos of a product to your reply, when the customer asks to see it or a photo would help them ' +
    'choose. Use productId from search-products. The photos are sent just before your reply text. When they ask ' +
    'about one option ("the red one", "in blue"), give its variantId: its own photo goes first.',
  inputSchema: z.object({
    productId: z.uuid().describe('productId from search-products'),
    variantId: z.uuid().optional().describe('The option they asked about, from search-products'),
    count: z.number().int().min(1).max(MAX_MESSAGE_IMAGES).optional().describe('How many photos, default 2'),
  }),
  outputSchema: z.object({ ok: z.boolean(), attached: z.number(), error: z.string().optional() }),
  execute: async ({ productId, variantId, count = 2 }, context) => {
    const outbox = replyOutbox(context.requestContext).photos
    const product = await getProduct(getDb(), productId)
    if (!product?.active) return { ok: false, attached: 0, error: 'No such product' }
    if (product.images.length === 0) {
      return { ok: false, attached: 0, error: 'This product has no photos yet; a teammate can send some' }
    }
    const room = MAX_MESSAGE_IMAGES - outbox.length
    // The option's own photo first; then the rest, leaving out photos the owner set for other options.
    const own = product.variants.find((v) => v.id === variantId)?.image
    const others = new Set(product.variants.map((v) => v.image).filter((i) => i && i !== own))
    const order = own ? [own, ...product.images.filter((url) => url !== own && !others.has(url))] : product.images
    const picked = order.filter((url) => !outbox.includes(url)).slice(0, Math.min(count, room))
    outbox.push(...picked)
    return { ok: picked.length > 0, attached: picked.length }
  },
})

/** "NPR 1,800", or "NPR 1,500 – 2,000" when its sizes cost different amounts. */
export function priceRange(prices: number[], currency: string) {
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  return low === high
    ? formatMoney(low, currency)
    : `${formatMoney(low, currency)} – ${formatMoney(high, currency).replace(/^[^\d]*/, '')}`
}

/** What a card says about stock, from the catalogue: the sizes in stock, or how few are left. */
function stockLine(product: { durationMinutes: number | null; variants: { label: string; stock: number }[] }) {
  if (product.durationMinutes) return undefined
  const inStock = product.variants.filter((v) => v.stock > 0)
  const left = inStock.reduce((n, v) => n + v.stock, 0)
  if (!inStock.length) return 'Out of stock'
  if (left <= 2) return `Only ${left} left`
  const named = inStock.map((v) => v.label).filter((l) => l !== 'Default')
  return named.length ? `${named.slice(0, 4).join(', ')} in stock` : undefined
}

export const sendProductCardsTool = createTool({
  id: 'send-product-cards',
  description:
    'Show products as cards: each with its photo, name, price and one button. Use it when the customer is ' +
    'choosing and a few products fit (up to 4, one card each). With a website the button opens the product’s ' +
    'page there; without one, tapping it tells you they want to order it. Name and price come from the catalogue; ' +
    'your reply text goes with the cards, so don’t repeat their names and prices. For several photos of one ' +
    'product, use send-product-photos instead.',
  inputSchema: z.object({
    productIds: z.array(z.uuid()).min(1).max(MAX_MESSAGE_IMAGES).describe('productId from search-products'),
    button: z
      .string()
      .min(2)
      .max(20)
      .describe('The button’s words in the customer’s language, the same on every card, e.g. "Buy" or "Order this"'),
    reasons: z
      .array(z.string().max(80))
      .max(MAX_MESSAGE_IMAGES)
      .optional()
      .describe(
        'One short line per product, in the same order: why it fits this customer, e.g. "Maroon silk, made for weddings"',
      ),
  }),
  outputSchema: z.object({ ok: z.boolean(), cards: z.number(), error: z.string().optional() }),
  execute: async ({ productIds, button, reasons = [] }, context) => {
    const { photos: outbox, cards } = replyOutbox(context.requestContext)
    const db = getDb()
    const skipped: string[] = []
    const why = new Map(productIds.map((id, i) => [id, reasons[i]?.trim() ?? '']))
    for (const id of new Set(productIds)) {
      const product = await getProduct(db, id)
      const photo = product?.images[0]
      if (!product?.active || !photo || outbox.includes(photo) || outbox.length >= MAX_MESSAGE_IMAGES) {
        skipped.push(product?.name ?? id)
        continue
      }
      const inStock = product.variants.filter((v) => v.stock > 0)
      outbox.push(photo)
      cards[photo] = {
        productId: product.id,
        title: product.name,
        price: priceRange(
          (inStock.length ? inStock : product.variants).map((v) => v.price),
          product.currency,
        ),
        button,
        ...(stockLine(product) ? { stock: stockLine(product) } : {}),
        ...(why.get(product.id) ? { why: why.get(product.id) } : {}),
        ...(product.pageUrl ? { link: product.pageUrl } : {}),
        // A synced store's own photo link is public; an upload is only when the app is.
        imageLink: product.storePhotoLinks[0] ?? publicLink(photo),
      }
    }
    const sent = productIds.length - skipped.length
    // The reasons go on the chat's latest search too, for the Product finder's page.
    const conversationId = context.requestContext?.get('conversationId')
    if (typeof conversationId === 'string' && !isTest(context))
      await noteSearchReasons(db, conversationId, Object.fromEntries([...why].filter(([, w]) => w)))
    return {
      ok: sent > 0,
      cards: sent,
      ...(skipped.length ? { error: `Not shown (no photo, not for sale, or no room): ${skipped.join(', ')}` } : {}),
    }
  },
})

export const updateCustomerProfileTool = createTool({
  id: 'update-customer-profile',
  outputValidation: 'warn',
  description:
    'Save details the customer has clearly shared about themselves, so you remember them next time: ' +
    "name, email, phone, delivery address, city, preferred language, sizes, preferences, useful notes, or the shop's own fields. " +
    'Only save what the customer actually said; never guess. Send only the fields that are new or changed. ' +
    'When a preference or note is no longer true, put a phrase from it in forget (and the new fact in preferences or notes).',
  inputSchema: z.object({
    name: z.string().max(200).optional(),
    email: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    address: z.string().max(300).optional().describe('Delivery address as the customer wrote it'),
    city: z.string().max(100).optional(),
    language: z.string().max(60).optional().describe('e.g. "Romanised Nepali", "English", "Hindi"'),
    sizes: z
      .record(z.string(), z.string())
      .optional()
      .describe('Sizes by product type, e.g. { "kurta": "XL", "shoes": "42" }'),
    preferences: z.array(z.string().max(120)).max(10).optional().describe('e.g. "likes red", "prefers cotton"'),
    notes: z.array(z.string().max(300)).max(5).optional().describe('e.g. "prefers cash on delivery"'),
    forget: z
      .array(z.string().min(3).max(120))
      .max(5)
      .optional()
      .describe('Phrases from preferences or notes that are no longer true, e.g. "prefers cash on delivery"'),
    fields: z
      .record(z.string(), z.string().max(200))
      .optional()
      .describe(
        'The shop\'s own fields by exact name, from "Not known yet" in the customer profile, e.g. { "Skin type": "dry" }; one of its options when it lists them',
      ),
  }),
  outputSchema: z.object({ ok: z.boolean() }),
  execute: async (input, context) => {
    if (isTest(context)) return { ok: true }
    const saved = await mergeCustomerProfile(getDb(), fromContext(context, 'contactId'), input, {
      conversationId: conversationIdFrom(context),
    })
    return { ok: Boolean(saved) }
  },
})

export const searchPastChatsTool = createTool({
  id: 'search-past-chats',
  description:
    "Search this customer's earlier chats, by meaning and by words, e.g. to recall what they asked about, " +
    'bought or were promised before. The summaries of their latest chats are already above; use this for details.',
  inputSchema: z.object({
    query: z
      .string()
      .min(2)
      .max(80)
      .describe('What you are looking for in a few words, e.g. "red dress size" or "refund promised"'),
  }),
  outputSchema: z.object({
    messages: z.array(z.object({ date: z.string(), from: z.string(), text: z.string() })),
  }),
  execute: async ({ query }, context) => {
    const db = getDb()
    return {
      messages: await searchPastChats(
        db,
        fromContext(context, 'contactId'),
        query,
        context.requestContext?.get('conversationId') as string | undefined,
        await embedQuery(db, query),
      ),
    }
  },
})

export const placeOrderTool = createTool({
  id: 'place-order',
  // It has side effects: a result that misses outputSchema is logged and returned as is, so the model doesn't
  // read it as a failure and run it again (Mastra's tools guide). The same goes for every tool here that writes.
  outputValidation: 'warn',
  description:
    'Place the order once the customer has confirmed the items, quantities and total. The order waits for a ' +
    'teammate to approve it. Calling this again before approval replaces the pending order with the new one, ' +
    'so always send the full order. Prices are taken from the catalogue.',
  inputSchema: z.object({
    items: z
      .array(
        z.object({
          variantId: z.string().describe('variantId from search-products'),
          quantity: z.number().int().min(1).max(99),
        }),
      )
      .min(1)
      .max(20),
    customerName: z.string().max(200),
    phone: z.string().max(40),
    address: z.string().max(300).describe('Delivery address as the customer wrote it'),
    city: z.string().max(80).optional().describe('City or town of the address, e.g. "Lalitpur"'),
    paymentMethod: z.string().max(60).optional().describe('Only if the customer said, e.g. "cash on delivery"'),
    paysOnDelivery: z
      .boolean()
      .optional()
      .describe(
        'true if they pay when it arrives (cash on delivery, in any words), false if they pay first; leave out if not said',
      ),
    notes: z.string().max(500).optional().describe('Anything the team should know, e.g. "gift wrap"'),
    tags: z
      .array(z.string().max(30))
      .max(5)
      .optional()
      .describe('Short tags for the team, only when the shop\'s rules say to tag such orders, e.g. "gift wrap"'),
    unsure: z
      .array(z.enum(ORDER_FIELDS))
      .max(ORDER_FIELDS.length)
      .describe(
        'Always send: the details you had to guess or the customer gave unclearly, e.g. "address" when it is a ' +
          'landmark ("near the temple") rather than a street, "phone" when it looks short; the team checks them ' +
          'before sending. [] when everything is clear',
      ),
    deliveryFee: z
      .number()
      .min(0)
      .optional()
      .describe('The delivery charge for this address from the shop’s delivery details (0 when they say free)'),
    deliveryRule: z
      .string()
      .max(120)
      .optional()
      .describe('Which delivery rule gave that charge, e.g. "Outside the valley"'),
    returnId: z
      .string()
      .optional()
      .describe(
        'Only for an exchange or replacement: the return it settles (from the team’s note). Its value counts as paid',
      ),
    discountCode: z
      .string()
      .max(40)
      .optional()
      .describe('A discount code the customer gave that check-coupon said works; what it takes off is worked out here'),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    error: z.string().optional(),
    orderNumber: z.number().optional(),
    status: z.string().optional(),
    total: z.string().optional(),
    replacedPendingOrder: z.boolean().optional(),
  }),
  execute: async (input, context) => {
    if (isTest(context)) return { ok: true, orderNumber: 0, status: 'test run: not saved' }
    const conversationId = conversationIdFrom(context)
    const contactId = fromContext(context, 'contactId')
    const db = getDb()
    try {
      // Stock from the shop's store as it is now, not as last synced.
      await refreshStoreStock(
        db,
        input.items.map((i) => i.variantId),
      )
      const { returnId, deliveryFee, deliveryRule, ...orderInput } = input
      // The AI picks the fee from the shop's delivery rules and names the rule; the owner sees both when
      // confirming, and an order the agent confirms itself gets a second check (confirm-order).
      const delivery =
        deliveryFee === undefined
          ? undefined
          : { fee: deliveryFee, rule: deliveryRule?.trim() || 'From the delivery details' }
      // A quick second look with the order's real total (a threshold like "free over 5,000" is easy to miss): if
      // the charge doesn't fit, the agent is told and works it out again.
      if (delivery) {
        const problem = await deliveryDoubt(db, delivery, input.items, [input.address, input.city])
        if (problem) return { ok: false, error: problem }
      }
      // An exchange: only for this customer's accepted or received return, once (or re-sending its own order).
      // A courier can't deliver to an impossible number: the agent asks again instead.
      if (input.phone) {
        const wrong = phoneProblem(input.phone, (await getWorkspace(db)).country)
        if (wrong) return { ok: false, error: wrong }
      }
      const settles = returnId ? await exchangeReturn(db, contactId, returnId) : null
      if (returnId && !settles) return { ok: false, error: 'That return can’t be exchanged now; ask the team.' }
      // The size kept aside for them goes back first, so the order below can take it.
      if (settles) await releaseHold(db, settles.id)
      // Always sent, so a resent order with clear details clears the earlier marks.
      const order = await placeOrder(db, {
        ...orderInput,
        unsure: [...new Set(orderInput.unsure)],
        delivery,
        contactId,
        conversationId,
        createdBy: 'ai',
      })
      if (settles) await creditExchange(db, settles, order)
      await addLabel(conversationId, 'order')
      await logAiActivity(db, {
        conversationId,
        kind: 'order_placed',
        summary: order.lines
          .map((l) => `${l.quantity}× ${l.productName}${l.variantLabel === 'Default' ? '' : ` (${l.variantLabel})`}`)
          .join(', '),
        data: { orderId: order.id, orderNumber: order.number, total: order.total, currency: order.currency },
      })
      if (!order.updated) {
        await notifyTeam(db, {
          kind: 'order',
          conversationId,
          orderId: order.id,
          actorType: 'ai',
          body: `${order.lines.length} ${order.lines.length === 1 ? 'item' : 'items'} · ${formatMoney(order.total, order.currency)}`,
        })
      }
      // Remember delivery details for next time, so the customer is not asked again.
      await mergeCustomerProfile(
        db,
        contactId,
        {
          name: input.customerName,
          phone: input.phone,
          address: input.address,
          ...(input.city ? { city: input.city } : {}),
        },
        { conversationId },
      )
      return {
        ok: true,
        orderNumber: order.number,
        status: 'awaiting approval by the team',
        total: order.discount
          ? `${formatMoney(order.total, order.currency)} (code ${order.discountCode} took ${formatMoney(order.discount, order.currency)} off)`
          : formatMoney(order.total, order.currency),
        replacedPendingOrder: order.updated,
      }
    } catch (err) {
      if (err instanceof OrderError) return { ok: false, error: err.message }
      throw err
    }
  },
})

/** Why a delivery charge doesn't fit the shop's rules for this order, or nothing when it does. */
export async function deliveryDoubt(
  db: Db,
  delivery: { fee: number; rule: string },
  items: { variantId: string; quantity: number }[],
  address: (string | undefined)[],
) {
  const rules = (await getAiSettings(db)).business.delivery ?? ''
  if (!rules.trim()) return null
  const prices = await db
    .select({ id: productVariants.id, price: productVariants.price })
    .from(productVariants)
    .where(
      inArray(
        productVariants.id,
        items.map((i) => i.variantId),
      ),
    )
  const itemsTotal = items.reduce(
    (sum, i) => sum + (prices.find((p) => p.id === i.variantId)?.price ?? 0) * i.quantity,
    0,
  )
  // Loaded on use: the second-opinion helper reaches the agents, which import these tools.
  const { judge } = await import('./guardrails/second-opinion.ts')
  const fits = await judge(
    {
      instructions: 'Is this delivery charge right for this order under the shop’s delivery rules?',
      criteria: {
        true: 'The rules give exactly this charge for this address and this items total (0 when they say it is free).',
        false:
          'The rules give a different charge for this address or total (for example it should be free), or do not cover it.',
      },
    },
    { rules, address: address.filter(Boolean).join(', '), itemsTotal, charge: delivery.fee, ruleUsed: delivery.rule },
    'delivery',
  ).catch(() => true)
  return fits
    ? null
    : `That delivery charge doesn’t fit the shop’s delivery details for this order (items total ${itemsTotal}, address ${address.filter(Boolean).join(', ')}). Work it out again from the details, or leave deliveryFee out for the team to set.`
}

/** The return an exchange order settles, if it may: this customer's, accepted or received, not yet used. */
async function exchangeReturn(db: Db, contactId: string, returnId: string) {
  const [row] = await db
    .select()
    .from(returns)
    .where(and(eq(returns.id, returnId), eq(returns.contactId, contactId)))
  if (!row || row.wants === 'refund') return null
  if (row.state === 'accepted' || row.state === 'received') return row
  // Re-sending the full order before approval replaces the same pending order.
  if (row.state === 'closed' && row.exchangeOrderId) {
    const [pending] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, row.exchangeOrderId), eq(orders.status, 'pending')))
    if (pending) return row
  }
  return null
}

/**
 * The returned items count as paid on the exchange order. If the new order costs less, the difference is the
 * owner's to refund (an approval); if more, the customer pays the rest like any balance.
 */
async function creditExchange(
  db: Db,
  ret: typeof returns.$inferSelect,
  order: { id: string; number: number; total: number; currency: string },
) {
  const credit = Math.min(ret.amount, order.total)
  await db
    .update(orders)
    .set({ amountPaid: credit, paymentStatus: credit >= order.total ? 'paid' : credit > 0 ? 'partial' : 'unpaid' })
    .where(eq(orders.id, order.id))
  const firstTime = ret.state !== 'closed'
  await closeReturn(db, ret.id, order.id)
  if (firstTime && ret.amount > order.total) {
    const owed = Math.round((ret.amount - order.total) * 100) / 100
    await requestApproval(db, {
      kind: 'refund',
      conversationId: ret.conversationId,
      summary: `Exchange for #${ret.orderNumber} costs less: refund the difference ${formatMoney(owed, ret.currency)}`,
      payload: {
        storeOrderId: ret.storeOrderId ? Number(ret.storeOrderId) : null,
        orderNumber: ret.orderNumber,
        amount: owed,
        currency: ret.currency,
        reason: `Difference after exchange (new order #${order.number})`,
      },
    })
  }
}

const orderStatusText = {
  pending: 'received, waiting for the team to confirm',
  confirmed: 'confirmed, being prepared',
  fulfilled: 'fulfilled (sent or handed over)',
  cancelled: 'cancelled',
} as const

/** An order as the customer may hear it: no phone, and only the town of the address. */
const orderView = z.object({
  orderNumber: z.number(),
  /** Sold on credit, or promised in chat: the day (YYYY-MM-DD) they said they'd pay what's still due by. */
  payBy: z.string().optional(),
  /** The customer confirmed the delivery details in chat (delivery-confirmed). */
  customerConfirmed: z.boolean().optional(),
  /** The delivery address of the customer's own order not yet sent, to confirm with them; never from find-order. */
  deliveryAddress: z.string().optional(),
  status: z.string(),
  items: z.array(z.string()),
  /** Everything the customer pays, with its parts when the order has a delivery charge or free delivery. */
  total: z.string(),
  payment: z.string(),
  /** Cash on delivery not yet paid in full: what the rider collects, delivery included. */
  toPayOnDelivery: z.string().optional(),
  /** How they chose to pay, as the order says (e.g. "Cash on delivery", "eSewa"). */
  paymentMethod: z.string().nullable().optional(),
  /** Cash on delivery (true), paying first (false), or not known. */
  paysOnDelivery: z.boolean().nullable().optional(),
  deliveryTown: z.string().nullable(),
  placedAt: z.string(),
  cancelReason: z.string().nullable(),
  /** Set once shipped, when the shop added it: share it word for word. */
  tracking: z
    .object({ courier: z.string().nullable(), number: z.string().nullable(), link: z.string().nullable() })
    .nullable(),
  /** Set for orders placed on the shop's website. */
  source: z.string().optional(),
  /**
   * The customer's own cash-on-delivery order not yet sent: what the shop's records say about it, a reason for care
   * or for trust. For the shop's skills to act on (an advance, a call); not something to recite to the customer.
   */
  checks: z.array(z.string()).optional(),
})

/**
 * The order's total as one fact: with a delivery charge its parts are spelled out, so nobody adds delivery on top of a
 * total that already has it; free delivery says so. A zero charge with no rule is left unsaid (not set yet).
 */
const totalText = (o: Awaited<ReturnType<typeof listOrders>>[number]) => {
  const total = formatMoney(o.total, o.currency)
  // Tax added on top: every part is spelled out so the AI never adds it again.
  if (o.tax > 0 && !o.taxIncluded) {
    const parts = [
      `items ${formatMoney(o.subtotal, o.currency)}`,
      o.discount > 0 ? `− code ${o.discountCode} ${formatMoney(o.discount, o.currency)}` : '',
      `+ tax ${formatMoney(o.tax, o.currency)}`,
      o.deliveryFee > 0 ? `+ delivery ${formatMoney(o.deliveryFee, o.currency)}` : '',
    ].filter(Boolean)
    return `${total} (${parts.join(' ')})`
  }
  if (o.discount > 0) {
    const delivery = o.deliveryFee > 0 ? ` + delivery ${formatMoney(o.deliveryFee, o.currency)}` : ''
    return `${total} (items ${formatMoney(o.subtotal, o.currency)} − code ${o.discountCode} ${formatMoney(o.discount, o.currency)}${delivery})`
  }
  if (o.deliveryFee > 0)
    return `${total} (items ${formatMoney(o.subtotal, o.currency)} + delivery ${formatMoney(o.deliveryFee, o.currency)})`
  return o.deliveryFeeRule ? `${total} (free delivery)` : total
}

const forCustomer = (
  o: Awaited<ReturnType<typeof listOrders>>[number],
  /** The customer's own order in this chat (check-orders), not one found by number and phone. */
  own: boolean,
): z.infer<typeof orderView> => ({
  orderNumber: o.number,
  status: o.returnedAt
    ? `sent, but came back undelivered${o.returnReason ? ` (${o.returnReason})` : ''}`
    : o.deliveredAt
      ? 'delivered'
      : o.courierStage === 'out_for_delivery'
        ? `sent, out for delivery today (${o.courierStatus})`
        : o.courierStage === 'attempt_failed'
          ? `sent, but the courier couldn’t deliver it yet (${o.courierStatus}); it still has the parcel`
          : orderStatusText[o.status],
  items: o.lines.map(
    (l) => `${l.quantity} × ${l.productName}${l.variantLabel === 'Default' ? '' : ` (${l.variantLabel})`}`,
  ),
  total: totalText(o),
  payment:
    o.paymentStatus === 'paid'
      ? 'paid'
      : o.paymentStatus === 'partial'
        ? `${formatMoney(o.amountPaid, o.currency)} paid, ${formatMoney(o.total - o.amountPaid, o.currency)} still due`
        : 'not paid yet',
  payBy: o.paymentStatus === 'paid' ? undefined : (o.payBy ?? undefined),
  paymentMethod: o.paymentMethod,
  paysOnDelivery: o.paysOnDelivery,
  toPayOnDelivery:
    o.paysOnDelivery && o.status !== 'cancelled' && !o.deliveredAt && cashToCollect(o) > 0
      ? formatMoney(cashToCollect(o), o.currency)
      : undefined,
  deliveryTown: o.city,
  placedAt: o.createdAt.slice(0, 10),
  tracking:
    o.courier || o.trackingNumber || o.trackingUrl
      ? { courier: o.courier, number: o.trackingNumber, link: o.trackingUrl }
      : null,
  cancelReason: o.cancelReason,
  customerConfirmed: Boolean(o.customerConfirmedAt),
  deliveryAddress:
    own && (o.status === 'pending' || o.status === 'confirmed')
      ? [o.address, o.city].filter(Boolean).join(', ') || undefined
      : undefined,
  checks:
    own && o.codChecks.length
      ? o.codChecks.map((c) => `${c.kind === 'care' ? 'Care' : 'Trust'}: ${c.text}`)
      : undefined,
})

export const checkOrdersTool = createTool({
  id: 'check-orders',
  description:
    "List this customer's recent orders with their status, items, totals and payment. If the order they ask " +
    'about is not here, use find-order.',
  inputSchema: z.object({}),
  outputSchema: z.object({ orders: z.array(orderView) }),
  execute: async (_input, context) => {
    // A practice chat's customer is made up, so they have no orders; a replayed real chat ("Try it") reads theirs.
    if (isTest(context) && typeof context.requestContext?.get('contactId') !== 'string') return { orders: [] }
    const found = await ordersForChat(getDb(), {
      conversationId: conversationIdFrom(context),
      contactId: fromContext(context, 'contactId'),
    })
    return { orders: found.map((o) => forCustomer(o, true)) }
  },
})

export const invoiceLinkTool = createTool({
  id: 'invoice-link',
  description:
    'Get the link to the invoice (bill, receipt) for one of this customer’s orders, to send when they ask for one. ' +
    'It opens on any phone and can be printed or saved as a PDF.',
  inputSchema: z.object({ orderNumber: z.number().int().describe('The order’s number, from check-orders') }),
  outputSchema: z.object({ ok: z.boolean(), url: z.string().optional(), error: z.string().optional() }),
  execute: async ({ orderNumber }, context) => {
    if (isTest(context)) return { ok: true, url: 'https://example.com/invoice/test' }
    const db = getDb()
    // Only this customer's own orders, as check-orders lists them.
    const mine = await ordersForChat(db, {
      conversationId: conversationIdFrom(context),
      contactId: fromContext(context, 'contactId'),
    })
    const order = mine.find((o) => o.number === orderNumber)
    if (!order) return { ok: false, error: `Order #${orderNumber} isn’t one of this customer’s orders.` }
    if (order.status === 'cancelled') return { ok: false, error: 'That order was cancelled, so it has no invoice.' }
    const token = await invoiceToken(db, order.id)
    return { ok: true, url: `${publicUrl}/invoice/${token}` }
  },
})

export const findOrderTool = createTool({
  id: 'find-order',
  description:
    'Open an order that check-orders does not list, with its order number and the phone number or email given ' +
    'on the order, all from the customer. Also finds orders placed on the shop’s website. Never guess or fill in ' +
    'any of them yourself.',
  inputSchema: z
    .object({
      orderNumber: z.number().int().min(1),
      phone: z.string().min(1).max(40).optional().describe('The phone number exactly as the customer wrote it'),
      email: z.string().min(3).max(200).optional().describe('The email exactly as the customer wrote it'),
    })
    .refine((v) => v.phone || v.email, 'Ask the customer for the phone number or email on the order'),
  outputSchema: z.object({
    found: z.boolean(),
    order: orderView.optional(),
    note: z.string().optional(),
  }),
  execute: async ({ orderNumber, phone, email }, context) => {
    if (isTest(context)) return { found: false, note: 'Test run: orders are not opened.' }
    const db = getDb()
    const conversationId = conversationIdFrom(context)
    const check = await checkOrder(db, {
      conversationId,
      orderNumber,
      phone,
      email,
      elsewhere: (n) => findStoreOrder(db, n),
    })
    if (check.result === 'opened-elsewhere') return { found: true, order: check.view }
    if (check.result === 'opened') {
      const [order] = await listOrders(db, { ids: [check.orderId] })
      return order ? { found: true, order: forCustomer(order, false) } : { found: false }
    }
    if (check.result === 'no-match') {
      return {
        found: false,
        note: `That number and ${phone ? 'phone' : 'email'} don't match an order. Ask them to check both. ${check.triesLeft} ${check.triesLeft === 1 ? 'try' : 'tries'} left.`,
      }
    }
    await handOver(
      db,
      conversationId,
      'order-check',
      check.result === 'locked'
        ? `Asked about order #${orderNumber}, which is locked after ${ORDER_CHECK_LIMITS.perOrder} wrong phone numbers`
        : `Gave the wrong order number or phone ${ORDER_CHECK_LIMITS.perChat} times`,
    )
    return { found: false, note: 'A teammate will help with this order. Tell the customer so, without details.' }
  },
})

export const searchKnowledgeTool = createTool({
  id: 'search-knowledge',
  description:
    "Search the shop's own knowledge base: FAQs, delivery, returns, payment and other policies, and pages " +
    'the team added. Use it for any question about how the shop works that the business details above do not answer.',
  inputSchema: z.object({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe('Key words in English plus any the customer used, e.g. "return exchange policy days firta"'),
  }),
  outputSchema: z.object({ results: z.array(z.object({ source: z.string(), text: z.string() })) }),
  execute: async ({ query }) => {
    const db = getDb()
    const hits = await searchKnowledge(db, query, 5, await embedQuery(db, query))
    return { results: hits.map((h) => ({ source: h.title, text: h.content })) }
  },
})

export const sendPaymentLinkTool = createTool({
  id: 'send-payment-link',
  outputValidation: 'warn',
  description:
    "Get the ways to pay one of this customer's orders, to share in your reply when they want to pay: an online " +
    "payment link (marked paid automatically) and the shop's own methods (QR code, bank or wallet details, cash). " +
    'QR codes are attached to your reply. Use orderNumber from place-order, check-orders or find-order.',
  inputSchema: z.object({
    orderNumber: z.number().int().describe('e.g. 1004'),
    askAdvance: z
      .string()
      .max(200)
      .optional()
      .describe(
        "Only when one of the shop's skills says to ask an advance on this cash-on-delivery order: why, in a few " +
          'words (e.g. "a past parcel came back"). The shop’s advance is then asked even on a smaller order.',
      ),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    total: z.string().optional(),
    payNow: z.string().optional().describe('What to ask for now: a deposit or an advance, or what is still due'),
    onDelivery: z.string().optional().describe('The rest, paid in cash on delivery'),
    whenReady: z.string().optional().describe('The rest of a pre-order, paid when it is ready'),
    payFirst: z.boolean().optional().describe('A pre-order paid in full first: no cash on delivery'),
    url: z.string().optional().describe('Online payment page; put it in the reply as is'),
    onlineMethods: z.array(z.string()).optional(),
    shopMethods: z
      .array(z.object({ details: z.string(), qrAttached: z.boolean() }))
      .optional()
      .describe('Share the details word for word; the team confirms these payments by hand'),
    note: z.string().optional(),
    error: z.string().optional(),
  }),
  execute: runOnce('send-payment-link', async ({ orderNumber, askAdvance }, context) => {
    if (isTest(context)) {
      return {
        ok: true,
        url: 'https://example.com/pay/test',
        total: '(test)',
        onlineMethods: ['eSewa'],
        shopMethods: [{ details: 'Bank transfer: account number (test)', qrAttached: false }],
      }
    }
    const contactId = fromContext(context, 'contactId')
    const [order] = await getDb()
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.number, orderNumber), eq(orders.contactId, contactId)))
    if (!order) return { ok: false, error: `Order #${orderNumber} is not this customer's` }
    if (askAdvance) {
      if (!(await advanceRule(getDb()))) {
        return {
          ok: false,
          error:
            'The shop has no advance set (Settings → Payments → Cash on delivery), so none can be asked. Go on without one, or hand it to the team if your skill says so.',
        }
      }
      try {
        await askOrderAdvance(getDb(), order.id, askAdvance)
      } catch (err) {
        if (err instanceof OrderError) return { ok: false, error: err.message }
        throw err
      }
    }
    // "Ask me": a teammate approves before the payment details go out.
    if ((await getPermissions(getDb())).paymentLinks === 'ask') {
      await requestApproval(getDb(), {
        kind: 'payment_link',
        conversationId: conversationIdFrom(context),
        summary: `Send the payment details for order #${orderNumber}${askAdvance ? ', asking the advance' : ''}`,
        payload: { orderId: order.id, orderNumber },
      })
      return {
        ok: true,
        note: 'Sent to the team to approve; they will send the payment details in a moment. Tell the customer it is on its way (do not say anything failed).',
      }
    }
    try {
      const options = await paymentOptions(getDb(), order.id)
      const outbox = replyOutbox(context.requestContext).photos
      const qrs = options.methods.flatMap((m) => (m.qrImage ? [m.qrImage] : []))
      const attached = qrs.filter((q) => !outbox.includes(q)).slice(0, MAX_MESSAGE_IMAGES - outbox.length)
      outbox.push(...attached)
      const money = (n: number) => formatMoney(n, options.order.currency)
      await logAiActivity(getDb(), {
        conversationId: conversationIdFrom(context),
        kind: 'payment_link',
        summary: `Payment details for order #${orderNumber}`,
        data: { orderId: order.id, orderNumber, total: options.order.total, currency: options.order.currency },
      })
      return {
        ok: true,
        total: money(options.order.total),
        payNow: money(options.advance ?? options.order.due),
        ...(options.advance
          ? { [options.deposit ? 'whenReady' : 'onDelivery']: money(options.order.total - options.advance) }
          : {}),
        ...(options.payFirst ? { payFirst: true } : {}),
        ...(options.link ? { url: options.link.url, onlineMethods: options.link.providers } : {}),
        shopMethods: options.methods.map((m) => ({
          details: describePaymentMethod(m),
          qrAttached: Boolean(m.qrImage && (attached.includes(m.qrImage) || outbox?.includes(m.qrImage))),
        })),
      }
    } catch (err) {
      if (err instanceof PaymentError) return { ok: false, error: err.message }
      throw err
    }
  }),
})

const MAX_UNANSWERED_NUDGES = 2

export const scheduleFollowUpTool = createTool({
  id: 'schedule-follow-up',
  outputValidation: 'warn',
  description:
    'Plan one short nudge if the customer does not reply, e.g. after sending a payment link or when they went quiet ' +
    'while choosing. It is called off automatically if they write first. Calling again replaces the planned one.',
  inputSchema: z.object({
    inHours: z.number().min(1).max(72).describe('Hours from now, e.g. 4 for later today, 20 for tomorrow'),
    reason: z.string().min(3).max(200).describe('What to follow up about, e.g. "payment for order #1004"'),
  }),
  outputSchema: z.object({ ok: z.boolean(), dueAt: z.string().optional(), error: z.string().optional() }),
  execute: runOnce('schedule-follow-up', async ({ inHours, reason }, context) => {
    if (isTest(context)) return { ok: true, dueAt: new Date(Date.now() + inHours * 3_600_000).toISOString() }
    const conversationId = conversationIdFrom(context)
    const db = getDb()
    const [conversation] = await db
      .select({ contactId: conversations.contactId, windowExpiresAt: conversations.windowExpiresAt })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
    if (!conversation) return { ok: false, error: 'Not in a customer chat' }
    let dueAt = new Date(Date.now() + inHours * 3_600_000)
    // On WhatsApp, Instagram and Messenger a nudge must go out while the 24-hour window is open.
    const closes = conversation.windowExpiresAt
    if (closes) {
      const latest = new Date(closes.getTime() - 15 * 60_000)
      if (latest.getTime() < Date.now() + 30 * 60_000) {
        return { ok: false, error: 'The messaging window closes too soon for a follow-up' }
      }
      if (dueAt > latest) dueAt = latest
    }
    const [{ nudges = 0 } = {}] = await db
      .execute<{ nudges: number }>(sql`
      select count(*)::int as nudges from goals g
      where g.conversation_id = ${conversationId} and g.kind = 'nudge' and g.attempts > 0
        and g.created_at > coalesce((select max(m.created_at) from messages m
          where m.conversation_id = ${conversationId} and m.direction = 'inbound'), 'epoch')`)
      .then((r) => r.rows)
    if (nudges >= MAX_UNANSWERED_NUDGES) {
      return { ok: false, error: 'Already followed up twice without a reply; wait for the customer' }
    }
    const planned = await db
      .select({ id: goals.id })
      .from(goals)
      .where(and(eq(goals.conversationId, conversationId), eq(goals.kind, 'nudge'), eq(goals.status, 'active')))
    for (const { id } of planned) {
      await endFollowUp(id, { status: 'cancelled', outcome: 'Replaced by a newer follow-up' })
    }
    // One message, called off if they write first; a nudge that can't go out in a day isn't worth sending late.
    await beginFollowUp({
      kind: 'nudge',
      objective: reason,
      conversationId,
      contactId: conversation.contactId,
      stopWhen: ['replied'],
      nextCheckAt: dueAt,
      maxAttempts: 1,
      gapHours: 4,
      deadlineAt: new Date(dueAt.getTime() + 24 * 3_600_000),
      createdBy: 'ai',
    })
    await logAiActivity(db, {
      conversationId,
      kind: 'follow_up',
      summary: reason,
      data: { dueAt: dueAt.toISOString() },
    })
    return { ok: true, dueAt: dueAt.toISOString() }
  }),
})

/** Teammates matched loosely by name or email, for tools that take a person the owner named in a playbook. */
async function findTeammate(name: string) {
  const db = getDb()
  const needle = `%${name.trim().replace(/[%_\\]/g, '\\$&')}%`
  const [user] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      and(
        or(ilike(users.name, needle), ilike(users.email, needle)),
        or(isNull(users.banned), eq(users.banned, false)),
        isShopMember(),
      ),
    )
    .limit(1)
  return user
}

export const systemNote = (conversationId: string, content: string) =>
  getDb()
    .insert(messages)
    .values({ conversationId, direction: 'outbound', senderType: 'system', content, status: 'sent' })

export const assignChatTool = createTool({
  id: 'assign-chat',
  outputValidation: 'warn',
  description:
    "Give this chat to a teammate (by name) or, without a name, to whoever is online, when a playbook or the shop's " +
    'instructions say so. Unlike handover-to-human, you keep replying unless told otherwise.',
  inputSchema: z.object({ teammate: z.string().max(80).optional().describe('Name as the owner wrote it, e.g. "Ram"') }),
  outputSchema: z.object({ ok: z.boolean(), assignedTo: z.string().optional(), error: z.string().optional() }),
  execute: async ({ teammate }, context) => {
    if (isTest(context)) return { ok: true, assignedTo: teammate ?? 'the next online teammate' }
    const conversationId = conversationIdFrom(context)
    const db = getDb()
    if (!teammate) {
      const picked = await autoAssign(db, conversationId)
      return picked
        ? { ok: true, assignedTo: picked.name }
        : { ok: false, error: 'Nobody is online, or it is already assigned' }
    }
    const user = await findTeammate(teammate)
    if (!user) return { ok: false, error: `No teammate called ${teammate}` }
    await db.update(conversations).set({ assigneeUserId: user.id }).where(eq(conversations.id, conversationId))
    await systemNote(conversationId, `Assigned to ${user.name} by the AI`)
    await notifyUsers(db, [user.id], { kind: 'assigned', conversationId, actorType: 'ai', body: '' })
    return { ok: true, assignedTo: user.name }
  },
})

export const addNoteTool = createTool({
  id: 'add-team-note',
  outputValidation: 'warn',
  description:
    'Leave a private note in this chat for the team (the customer never sees it), e.g. a summary of a bulk enquiry. ' +
    'Name a teammate to @mention and notify them.',
  inputSchema: z.object({
    text: z.string().min(1).max(1000),
    mention: z.string().max(80).optional().describe('Teammate to notify, by name'),
  }),
  outputSchema: z.object({ ok: z.boolean(), error: z.string().optional() }),
  execute: runOnce('add-team-note', async ({ text, mention }, context) => {
    if (isTest(context)) return { ok: true }
    const conversationId = conversationIdFrom(context)
    const db = getDb()
    const user = mention ? await findTeammate(mention) : undefined
    if (mention && !user) return { ok: false, error: `No teammate called ${mention}` }
    await db.insert(messages).values({
      conversationId,
      direction: 'outbound',
      senderType: 'ai',
      agentKey: 'sales',
      // The note's own @mention is enough; add one only when the AI did not write it.
      content: user && !text.includes('@') ? `@${user.name} ${text}` : text,
      isPrivate: true,
      mentions: user ? [user.id] : [],
      status: 'sent',
    })
    if (user)
      await notifyUsers(db, [user.id], { kind: 'mention', conversationId, actorType: 'ai', body: text.slice(0, 200) })
    return { ok: true }
  }),
})

/** A code from the shop's own list, checked for this customer; undefined when the shop has no such code. */
async function shopCouponCheck(db: Db, code: string, contactId: string) {
  // The items total isn't known yet: the minimum is reported, and place-order works out the real amount.
  const check = await checkDiscountCode(db, { code, subtotal: Number.MAX_SAFE_INTEGER, contactId })
  if (!check.row) return undefined
  const { row } = check
  const { currency } = await getWorkspace(db)
  return {
    found: true,
    valid: check.works,
    ...(check.works ? {} : { reason: check.reason }),
    discount:
      row.kind === 'percent' ? `${row.value}% off the items` : `${formatMoney(row.value, currency)} off the items`,
    ...(row.minOrder > 0 ? { minimumSpend: formatMoney(row.minOrder, currency) } : {}),
    ...(row.endsAt ? { expires: row.endsAt.toISOString().slice(0, 10) } : {}),
    onlySomeCustomers: Boolean(row.contactId),
    ...(row.note ? { note: row.note } : {}),
  }
}

export const referralCodeTool = createTool({
  id: 'referral-code',
  outputValidation: 'warn',
  description:
    'Get this customer’s own refer-a-friend code, when they want to recommend the shop or ask about referrals. ' +
    'Friends get the offer on their first order; the customer gets a thank-you once the shop approves it. Never ' +
    'promise the thank-you as certain or say when it comes.',
  inputSchema: z.object({}),
  outputSchema: z.object({
    code: z.string().optional(),
    friendGets: z.string().optional(),
    note: z.string().optional(),
  }),
  execute: async (_input, context) => {
    if (isTest(context)) return { code: 'FRIEND1234', friendGets: '10% off their first order' }
    const db = getDb()
    const mine = await referralCodeFor(db, fromContext(context, 'contactId'))
    if (!mine) return { note: 'The shop has no refer-a-friend offer.' }
    const { currency } = await getWorkspace(db)
    const f = mine.offer.friend
    return {
      code: mine.code,
      friendGets: `${f.kind === 'percent' ? `${f.value}%` : formatMoney(f.value, currency)} off their first order`,
    }
  },
})

export const pointsTool = createTool({
  id: 'points',
  outputValidation: 'warn',
  description:
    'This customer’s points: how many they have and what they are worth off an order. Use when they ask about ' +
    'points, rewards or loyalty. To use them, pass use with how many they want to use: the shop approves it and ' +
    'then sends them a code; never say it is done before that.',
  inputSchema: z.object({
    use: z.number().int().min(1).optional().describe('Only when the customer asked to use this many points'),
  }),
  outputSchema: z.object({
    points: z.number().optional(),
    worth: z.string().optional(),
    asked: z.string().optional(),
    note: z.string().optional(),
  }),
  execute: async ({ use }, context) => {
    if (isTest(context))
      return use ? { asked: `${use} points, waiting for the shop` } : { points: 240, worth: 'NPR 120' }
    const db = getDb()
    const contactId = fromContext(context, 'contactId')
    const { currency } = await getWorkspace(db)
    if (use) {
      try {
        const asked = await askPointsUse(db, { contactId, conversationId: conversationIdFrom(context), points: use })
        return {
          asked: `${asked.points} points (${asked.value} off) asked of the shop; a code comes once they approve`,
        }
      } catch (err) {
        if (err instanceof PointsError) return { note: err.message }
        throw err
      }
    }
    const status = await pointsFor(db, contactId)
    if (!status) return { note: 'The shop has no points.' }
    return {
      points: status.points,
      worth: formatMoney(status.worth, currency),
      ...(status.waiting ? { note: `${status.waiting} more are waiting for the shop to approve` } : {}),
    }
  },
})

export const stampCardTool = createTool({
  id: 'stamp-card',
  description:
    'How many stamps this customer has on the shop’s stamp card and how many more orders earn a thank-you. Use ' +
    'when they ask about points, rewards or loyalty. The thank-you is sent once the shop approves it.',
  inputSchema: z.object({}),
  outputSchema: z.object({
    stamps: z.number().optional(),
    of: z.number().optional(),
    reward: z.string().optional(),
    note: z.string().optional(),
  }),
  execute: async (_input, context) => {
    if (isTest(context)) return { stamps: 2, of: 5, reward: '10% off' }
    const db = getDb()
    const status = await stampsFor(db, fromContext(context, 'contactId'))
    if (!status) return { note: 'The shop has no stamp card.' }
    const { currency } = await getWorkspace(db)
    const r = status.card.reward
    return {
      stamps: Math.min(status.stamps, status.card.orders),
      of: status.card.orders,
      reward: r.kind === 'percent' ? `${r.value}% off` : `${formatMoney(r.value, currency)} off`,
    }
  },
})

export const checkCouponTool = createTool({
  id: 'check-coupon',
  description:
    'Check a discount code the customer mentions, the shop’s own or its online store’s: whether it works, how much ' +
    'it takes off, minimum spend and expiry. Never say a code works, or how much it gives, without checking it here. ' +
    'A shop code goes on the order through place-order’s discountCode.',
  inputSchema: z.object({ code: z.string().min(1).max(60).describe('The code exactly as the customer wrote it') }),
  outputSchema: z.object({
    found: z.boolean(),
    valid: z.boolean().optional(),
    reason: z.string().optional(),
    discount: z.string().optional(),
    minimumSpend: z.string().optional(),
    maximumSpend: z.string().optional(),
    expires: z.string().optional(),
    freeShipping: z.boolean().optional(),
    onlySomeProducts: z.boolean().optional(),
    onlySomeCustomers: z.boolean().optional(),
    note: z.string().optional(),
  }),
  execute: async ({ code }, context) => {
    if (isTest(context)) return { found: false, note: 'Test run: coupons are not checked.' }
    const shopCode = await shopCouponCheck(getDb(), code, fromContext(context, 'contactId'))
    if (shopCode) return shopCode
    try {
      return await storeCoupon(getDb(), code)
    } catch (err) {
      if (err instanceof ConnectorProblem) return { found: false, note: `Couldn’t check it: ${err.message}` }
      throw err
    }
  },
})

export const storeCheckoutTool = createTool({
  id: 'store-checkout',
  outputValidation: 'warn',
  description:
    'When the customer wants to pay online on the shop’s website, create their order in the online store (with ' +
    'their coupon, if any) and get the store’s payment link and final total. Send the link as is and quote the ' +
    'total it returns. Only after the customer confirmed the items.',
  inputSchema: z.object({
    items: z
      .array(
        z.object({
          variantId: z.string().describe('variantId from search-products'),
          quantity: z.number().int().min(1).max(99),
        }),
      )
      .min(1)
      .max(20),
    coupon: z.string().max(60).optional().describe('A code check-coupon said works'),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    url: z.string().optional(),
    total: z.string().optional(),
    totalAmount: z.number().optional(),
    orderNumber: z.string().optional(),
    note: z.string().optional(),
    error: z.string().optional(),
  }),
  execute: runOnce('store-checkout', async ({ items, coupon }, context) => {
    if (isTest(context)) return { ok: true, url: 'https://example.com/checkout/test', total: 'NPR 0' }
    const db = getDb()
    const conversationId = conversationIdFrom(context)
    const contactId = fromContext(context, 'contactId')
    const [contact] = await db
      .select({ name: contacts.name, phone: contacts.phone, email: contacts.email })
      .from(contacts)
      .where(eq(contacts.id, contactId))
    try {
      const order = await storeCheckout(db, {
        items,
        coupon,
        customer: contact ?? {},
        note: 'Started in a chat; the customer pays on the website.',
      })
      const total = formatMoney(order.total, order.currency)
      await logAiActivity(db, {
        conversationId,
        kind: 'payment_link',
        summary: `Website checkout for store order #${order.orderNumber}${coupon ? ` with ${coupon}` : ''}`,
        data: { orderNumber: Number(order.orderNumber), total: order.total, currency: order.currency },
      })
      return {
        ok: true,
        url: order.url,
        total,
        totalAmount: order.total,
        orderNumber: order.orderNumber,
        ...(order.skipped ? { note: `${order.skipped} item(s) aren’t sold on the website and were left out.` } : {}),
      }
    } catch (err) {
      if (err instanceof ConnectorProblem) return { ok: false, error: err.message }
      throw err
    }
  }),
})

export const deliveryFeeTool = createTool({
  id: 'delivery-fee',
  description:
    'The online store’s delivery zones and what each costs (flat rate, free over an amount, pickup). Pick the ' +
    'zone for the customer’s area and quote only what it says; if no zone fits, say a teammate will confirm.',
  inputSchema: z.object({ area: z.string().max(120).describe('Where the customer wants delivery, as they said it') }),
  outputSchema: z.object({
    zones: z.array(z.object({ name: z.string(), areas: z.array(z.string()), options: z.array(z.string()) })),
    note: z.string().optional(),
  }),
  execute: async (_input, context) => {
    if (isTest(context)) return { zones: [], note: 'Test run' }
    try {
      const zones = await storeDeliveryZones(getDb())
      if (!zones) return { zones: [], note: 'No online store is connected; use the shop’s delivery details.' }
      if (!zones.length) return { zones: [], note: 'The store has no delivery fees set; a teammate will confirm.' }
      return {
        zones,
        note: 'These are the store’s delivery fees: quote these, in their currency, instead of any general delivery details.',
      }
    } catch (err) {
      // The reason (like a missing Shopify access) is the owner's to fix, not something to tell the customer.
      if (err instanceof ConnectorProblem) {
        return {
          zones: [],
          note: 'The store’s delivery fees can’t be read: answer from the shop’s delivery details instead.',
        }
      }
      throw err
    }
  },
})

export const requestRefundTool = createTool({
  id: 'request-refund',
  outputValidation: 'warn',
  description:
    'Ask the team to refund an online-store order when the customer wants their money back. Only for an order ' +
    'this chat has opened (find-order or check-orders). A teammate decides; never say it is refunded.',
  inputSchema: z.object({
    orderNumber: z.number().int().min(1),
    reason: z.string().min(3).max(300).describe('Why, in the customer’s words'),
    amount: z.number().positive().optional().describe('Only for a part refund the customer asked for'),
    rule: ruleInput,
  }),
  outputSchema: z.object({ ok: z.boolean(), note: z.string() }),
  execute: runOnce('request-refund', async ({ orderNumber, reason, amount, rule }, context) => {
    if (isTest(context)) return { ok: true, note: 'Test run: no refund requested.' }
    const db = getDb()
    const conversationId = conversationIdFrom(context)
    const contactId = fromContext(context, 'contactId')
    // Whose order it is, decided here: a chat order of this customer sent to the store, or a website order this
    // chat opened with its phone or email.
    const [own] = await db
      .select({ external: orders.externalOrderId, total: orders.total, currency: orders.currency })
      .from(orders)
      .where(and(eq(orders.number, orderNumber), eq(orders.contactId, contactId)))
    let storeOrderId: number | null = own?.external ? Number(own.external) : null
    let total = own?.total ?? 0
    let currency = own?.currency ?? ''
    if (!storeOrderId) {
      const [opened] = await db
        .select({ id: orderChecks.id })
        .from(orderChecks)
        .where(
          and(
            eq(orderChecks.conversationId, conversationId),
            eq(orderChecks.orderNumber, orderNumber),
            eq(orderChecks.matched, true),
          ),
        )
        .limit(1)
      if (!opened) {
        return { ok: false, note: 'Open the order first with find-order (its number and the phone or email on it).' }
      }
      const found = await findStoreOrder(db, orderNumber).catch(() => null)
      if (!found) return { ok: false, note: 'That order is not in the online store; a teammate will help.' }
      storeOrderId = found.storeOrderId
      total = Number(found.view.total.replace(/[^\d.]/g, ''))
      currency = found.view.total.replace(/[\d.,\s]/g, '')
    }
    const refund = amount && amount < total ? amount : total
    await requestApproval(db, {
      kind: 'refund',
      conversationId,
      summary: `Refund order #${orderNumber}: ${formatMoney(refund, currency || 'USD')} · ${reason}`,
      payload: { storeOrderId, orderNumber, amount: refund, currency, reason },
      rule,
    })
    return {
      ok: true,
      note: 'Sent to the team to decide. Tell the customer a teammate will look at the refund soon; don’t promise it.',
    }
  }),
})

/** How many prices under the floor the AI may try per item in a chat before it must hold: no guessing the floor. */
const OFFER_TRIES = 3

export const offerPriceTool = createTool({
  id: 'offer-price',
  outputValidation: 'warn',
  description:
    'When the customer bargains, offer a lower price for one of an item: you choose the price, following the ' +
    'shop’s bargaining skill if it has one. The shop approves it or says it’s too low (it never says how low it ' +
    'can go). Only say a price this approved; an order placed in this chat uses it.',
  inputSchema: z.object({
    variantId: z.string().describe('variantId from search-products'),
    price: z.number().positive().describe('The price for one you want to offer'),
    quantity: z.number().int().min(1).max(99).default(1),
    asked: z.number().positive().optional().describe('The price for one the customer offered, if they said one'),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    price: z.string().optional(),
    listPrice: z.string().optional(),
    approvedByShop: z.boolean().optional(),
    note: z.string(),
  }),
  execute: async ({ variantId, price, quantity, asked }, context) => {
    const db = getDb()
    const conversationId = conversationIdFrom(context)
    const { guardrails } = await getPermissions(db)
    const [v] = await db
      .select({
        price: productVariants.price,
        cost: productVariants.costPrice,
        currency: products.currency,
        active: products.active,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(productVariants.id, variantId))
    if (!v?.active) return { ok: false, note: 'That item is not in the catalogue.' }
    const money = (n: number) => formatMoney(n, v.currency)
    if (guardrails.discountMaxPercent <= 0) {
      return { ok: false, listPrice: money(v.price), note: 'This shop’s prices are fixed. Say so kindly.' }
    }
    if (v.price * quantity < guardrails.discountMinOrder) {
      return {
        ok: false,
        listPrice: money(v.price),
        note: `Lower prices start at orders of ${money(guardrails.discountMinOrder)}. Quote the normal price.`,
      }
    }
    const offers = await db
      .select({ price: priceOffers.price, approved: priceOffers.final, round: priceOffers.round })
      .from(priceOffers)
      .where(and(eq(priceOffers.conversationId, conversationId), eq(priceOffers.variantId, variantId)))
    const open = (await openOffers(db, conversationId)).get(variantId)
    // Never back up: once a price was offered in this chat, a later one can't be higher.
    if (open && price > open.price) {
      return {
        ok: true,
        price: money(open.price),
        listPrice: money(v.price),
        approvedByShop: true,
        note: `You already offered ${money(open.price)} in this chat; keep to it or go lower.`,
      }
    }
    if (price >= v.price) return { ok: false, listPrice: money(v.price), note: 'That is not lower than the price.' }
    const floor = bargainFloor({
      price: v.price,
      cost: v.cost,
      maxDiscountPercent: guardrails.discountMaxPercent,
      minMarginPercent: guardrails.minMarginPercent,
    })
    const refused = offers.filter((o) => o.round === 0).length
    if (price < floor) {
      if (!isTest(context)) {
        // A refused try is kept as round 0, so the AI can't keep guessing until it finds the floor.
        await db.insert(priceOffers).values({
          conversationId,
          variantId,
          listPrice: v.price,
          price,
          round: 0,
          asked: asked ?? null,
          expiresAt: new Date(Date.now() + OFFER_HOURS * 3_600_000),
        })
      }
      return {
        ok: false,
        listPrice: money(v.price),
        note:
          refused + 1 >= OFFER_TRIES
            ? 'Too low. Hold at your last offer (or the normal price) as your best; do not try lower again.'
            : 'Too low for this item. Offer a higher price, or something other than a price cut. Never mention limits.',
      }
    }
    const approved = Math.round(price * 100) / 100
    if (!isTest(context)) {
      await db.insert(priceOffers).values({
        conversationId,
        variantId,
        listPrice: v.price,
        price: approved,
        round: offers.filter((o) => o.round > 0).length + 1,
        asked: asked ?? null,
        final: approved <= floor,
        expiresAt: new Date(Date.now() + OFFER_HOURS * 3_600_000),
      })
    }
    return {
      ok: true,
      price: money(approved),
      listPrice: money(v.price),
      approvedByShop: true,
      note: 'Approved. Offer it in your own words; the order will use it. Never mention how prices are worked out.',
    }
  },
})

/** Writes the AI's handover note onto the chat's latest handover, for the teammate who takes it. */
async function noteHandover(db: Db, conversationId: string) {
  // Loaded here, not at the top: copilot reaches the agents, which need these tools first.
  const { writeHandoverNote } = await import('./copilot.ts')
  const note = await writeHandoverNote(db, conversationId)
  if (!note) return
  await db.execute(sql`
    update ai_activity set data = data || ${JSON.stringify({ note })}::jsonb
    where id = (select id from ai_activity where conversation_id = ${conversationId} and kind = 'handed_over'
      order by created_at desc limit 1)`)
}
