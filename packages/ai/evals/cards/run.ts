/**
 * Product cards eval: when a customer is choosing, the Sales agent shows a few products as cards (photo, name,
 * price, button), with names and prices from the catalogue and a button in the customer's language; asked for
 * more photos of one product, it sends photos instead. Made-up chats in the dev shop; nothing is sent.
 *
 *   pnpm --filter @omni/ai eval:cards
 */
import { RequestContext } from '@mastra/core/request-context'
import { contacts, conversations, eq, getDb, inArray, inboxes, inShop, products, shopEvents, sql } from '@omni/db'
import { getMastra } from '../../src/index.ts'
import type { ReplyCards } from '../../src/tools.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const made = { conversations: [] as string[], contacts: [] as string[] }
  const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
  if (!inbox) throw new Error('The dev shop needs one inbox')

  /** One reply: the tools it used, the photos and cards it picked, and its text. */
  const run = async (text: string) => {
    const [contact] = await db.insert(contacts).values({ name: 'Eval cards' }).returning({ id: contacts.id })
    if (!contact) throw new Error('no contact')
    made.contacts.push(contact.id)
    const [chat] = await db
      .insert(conversations)
      .values({ inboxId: inbox.id, contactId: contact.id })
      .returning({ id: conversations.id })
    if (!chat) throw new Error('no conversation')
    made.conversations.push(chat.id)
    const rc = new RequestContext<{ conversationId: string; contactId: string; photos: string[]; cards: ReplyCards }>()
    const photos: string[] = []
    const cards: ReplyCards = {}
    rc.set('conversationId', chat.id)
    rc.set('contactId', contact.id)
    rc.set('photos', photos)
    rc.set('cards', cards)
    const result = await getMastra()
      .getAgentById('sales-draft')
      .generate([{ role: 'user', content: text }], { requestContext: rc })
    const tools = result.steps.flatMap((s) =>
      s.toolCalls.map((t) => (t as { payload?: { toolName?: string } }).payload?.toolName ?? ''),
    )
    return { tools: tools.join(','), photos, cards: Object.values(cards), text: result.text }
  }

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
  }

  try {
    console.log('# Product cards eval\n')
    const choosing = await run('Hi! What snowboards do you have? Show me a few options.')
    check('choosing: shows a few products as cards', choosing.cards.length >= 2, `${choosing.tools} · ${choosing.text}`)
    const names = choosing.cards.map((c) => c.title)
    const catalogue = names.length
      ? await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.name, names))
      : []
    check(
      'card names are the catalogue’s, each on a product it was made from',
      catalogue.length === new Set(names).size &&
        choosing.cards.every((c) => catalogue.some((p) => p.id === c.productId)),
      JSON.stringify(choosing.cards.map((c) => ({ title: c.title, price: c.price }))),
    )

    const nepali = await run('स्नोबोर्डहरूको फोटो देखाउनुस् न, कति पर्छ?')
    const devanagari = /\p{Script=Devanagari}/u
    check(
      'customer writes Nepali: the button is in the reply’s language',
      nepali.cards.length > 0 && nepali.cards.every((c) => devanagari.test(c.button) === devanagari.test(nepali.text)),
      `${nepali.tools} · ${nepali.cards.map((c) => c.button).join(', ')} · ${nepali.text}`,
    )

    const [liquid] = await db
      .select({ name: products.name })
      .from(products)
      .where(eq(products.name, 'The Collection Snowboard: Liquid'))
    if (liquid) {
      const morePhotos = await run(`Can I see more photos of the ${liquid.name}?`)
      check(
        'more photos of one product: photos, not cards',
        morePhotos.photos.length > 0 && morePhotos.cards.length === 0,
        `${morePhotos.tools} · ${morePhotos.text}`,
      )
    }
  } finally {
    await db.delete(shopEvents).where(inArray(shopEvents.subjectId, made.conversations))
    await db.delete(conversations).where(inArray(conversations.id, made.conversations))
    await db.delete(contacts).where(inArray(contacts.id, made.contacts))
  }
  recordEval('cards', 'product cards', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
