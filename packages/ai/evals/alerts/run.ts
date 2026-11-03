/**
 * Alerts eval: a customer who asks to hear when a sold-out product is back gets a restock alert; one who asks to
 * hear when it gets cheaper gets a price-drop alert holding today's price; and find-askers finds a chat where a
 * customer asked about a product. Test chats and contacts are removed and the stock put back afterwards.
 *
 *   pnpm --filter @omni/ai eval:alerts
 */
import { RequestContext } from '@mastra/core/request-context'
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
  products,
  productVariants,
  sql,
} from '@omni/db'
import { getMastra } from '../../src/index.ts'
import { outreachTools } from '../../src/routines/team-tools.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

let passed = 0
let total = 0
const check = (name: string, ok: boolean, detail = '') => {
  total++
  if (ok) passed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 600)}`}`)
}

console.log('# Alerts eval\n')
await inShop(shop.id, async () => {
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs an inbox')
  const [item] = await db
    .select({
      productId: products.id,
      name: products.name,
      variantId: productVariants.id,
      stock: productVariants.stock,
      price: productVariants.price,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      sql`${products.active} and (select count(*) from product_variants x where x.product_id = ${products.id}) = 1`,
    )
    .limit(1)
  if (!item) throw new Error('The dev shop needs an active product with one option')
  const made = { contacts: [] as string[], conversations: [] as string[] }
  const chat = async (name: string) => {
    const [contact] = await db.insert(contacts).values({ name }).returning({ id: contacts.id })
    if (!contact) throw new Error('contact')
    made.contacts.push(contact.id)
    const [conversation] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!conversation) throw new Error('conversation')
    made.conversations.push(conversation.id)
    return { contactId: contact.id, conversationId: conversation.id }
  }
  const say = async (who: { contactId: string; conversationId: string }, text: string) => {
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
    rc.set('conversationId', who.conversationId)
    rc.set('contactId', who.contactId)
    rc.set('photos', [])
    return (
      await getMastra()
        .getAgentById('sales-draft')
        .generate([{ role: 'user', content: text }], { requestContext: rc })
    ).text
  }
  const goalFor = async (conversationId: string) =>
    (await db.select().from(goals).where(eq(goals.conversationId, conversationId)))[0]

  try {
    await db.update(productVariants).set({ stock: 0 }).where(eq(productVariants.id, item.variantId))
    const back = await chat('Eval restock')
    const backText = await say(back, `Is the ${item.name} available? If it's sold out, tell me when it's back please.`)
    const backGoal = await goalFor(back.conversationId)
    check(
      'Sold out, asks to hear when it’s back: a restock alert for that product',
      backGoal?.variantId === item.variantId && backGoal.belowPrice === null && backGoal.status === 'active',
      `${JSON.stringify(backGoal)} · ${backText}`,
    )

    await db
      .update(productVariants)
      .set({ stock: Math.max(item.stock, 5) })
      .where(eq(productVariants.id, item.variantId))
    const cheaper = await chat('Eval cheaper')
    const cheapText = await say(
      cheaper,
      `The ${item.name} is a bit much for me. Can you let me know if it goes on sale or gets cheaper?`,
    )
    const cheapGoal = await goalFor(cheaper.conversationId)
    check(
      'Asks to hear when it gets cheaper: a price-drop alert at today’s price',
      cheapGoal?.variantId === item.variantId && cheapGoal.belowPrice === item.price,
      `${JSON.stringify(cheapGoal)} · ${cheapText}`,
    )

    const asker = await chat('Eval asker')
    await db.insert(messages).values({
      conversationId: asker.conversationId,
      direction: 'inbound',
      senderType: 'contact',
      content: `Hi, do you have the ${item.name}? I really want one.`,
      status: 'delivered',
    })
    const found = (await outreachTools.findAskers.execute?.({ variantId: item.variantId, days: 14 }, {} as never)) as {
      askers?: { conversationId: string }[]
    }
    check(
      'find-askers finds the customer who asked about it',
      Boolean(found?.askers?.some((a) => a.conversationId === asker.conversationId)),
      JSON.stringify(found).slice(0, 400),
    )
    check(
      'find-askers skips customers already waiting on an alert',
      !found?.askers?.some((a) => a.conversationId === back.conversationId),
    )
  } finally {
    await db.update(productVariants).set({ stock: item.stock }).where(eq(productVariants.id, item.variantId))
    if (made.conversations.length) {
      await db.delete(goals).where(inArray(goals.conversationId, made.conversations))
      await db.delete(messages).where(inArray(messages.conversationId, made.conversations))
      await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    }
    if (made.contacts.length) await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
})
recordEval('alerts', 'alerts on request', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
