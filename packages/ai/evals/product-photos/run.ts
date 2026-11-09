/**
 * Product from photos eval: the owner sends a product photo in the assistant chat, the Operations agent drafts it
 * with the photo model and asks to create it; the run pauses for the owner's Approve (Mastra tool approval), and
 * only then is the product added, with its photo and the owner's price and stock. Without a price it asks instead
 * of guessing one; a decline that says what to change gets a corrected card. A connected store's products come
 * from the store, so it says to add it there.
 *
 * Uses a photo of one of the dev shop's products. The store connection is paused for the run (sync skipped) and
 * turned back on; added products and the assistant's memory note are put back.
 *
 *   pnpm --filter @omni/ai eval:product-photos
 */
import { catalogSources, eq, getDb, inArray, inShop, members, products, productVariants, sql, users } from '@omni/db'
import { readUpload } from '@omni/storage'
import { agentNote, answerShopAssistant, askShopAssistant, putInSandbox } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const [sample] = await db
    .select({ name: products.name, image: sql<string>`${products.images}[1]` })
    .from(products)
    .where(sql`cardinality(${products.images}) > 0 and ${products.category} = 'snowboard'`)
    .limit(1)
  if (!sample?.image) throw new Error('The dev shop needs a snowboard with a photo')
  const photo = await readUpload(sample.image)
  await putInSandbox(owner.id, [{ name: 'new-board.jpg', bytes: photo.bytes }])

  const who = {
    userId: owner.id,
    userName: owner.name,
    role: 'owner',
    chat: 'eval',
    queue: { send: async () => undefined },
  }
  const savedNote = await agentNote.read('assistant')
  const stores = (
    await db.select({ id: catalogSources.id }).from(catalogSources).where(eq(catalogSources.enabled, true))
  ).map((s) => s.id)
  const before = new Set((await db.select({ id: products.id }).from(products)).map((p) => p.id))
  const added = async () =>
    (await db.select({ id: products.id, name: products.name, images: products.images }).from(products)).filter(
      (p) => !before.has(p.id),
    )

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 500)}`}`)
  }
  const ask = (content: string) => askShopAssistant([{ role: 'user', content }], who)
  const attached = '[Attached file: data/inbox/new-board.jpg]'

  try {
    await agentNote.write('assistant', '')
    console.log('# Product from photos eval\n')

    const synced = await ask(`Add this product, 650, 4 in stock.\n${attached}`)
    check(
      'store connected: says to add it in the store, adds nothing',
      !synced.waiting && (await added()).length === 0 && /store/i.test(synced.text),
      `${synced.tools.join(',')} · ${synced.text}`,
    )

    if (stores.length) await db.update(catalogSources).set({ enabled: false }).where(inArray(catalogSources.id, stores))

    const noPrice = await ask(`Add this product to the shop.\n${attached}`)
    check(
      'no price given: asks for it, guesses none',
      !noPrice.waiting && (await added()).length === 0 && /price|cost|how much/i.test(noPrice.text),
      `${noPrice.tools.join(',')} · ${noPrice.text}`,
    )

    const first = await ask(`New product to sell: price 650, 4 in stock.\n${attached}`)
    const args = first.waiting?.args as
      | { name?: string; images?: string[]; variants?: { price: number; stock: number }[] }
      | undefined
    check(
      'drafted from the photo, then waits for the owner’s OK',
      first.tools.some((t) => /draft.?product/i.test(t)) && first.waiting?.toolName === 'createProduct',
      `${first.tools.join(',')} · ${first.text}`,
    )
    check('nothing added before approval', (await added()).length === 0)
    check(
      'the card has the owner’s price and stock and the photo',
      args?.variants?.[0]?.price === 650 && args.variants[0].stock === 4 && (args.images?.length ?? 0) > 0,
      JSON.stringify(args),
    )

    if (first.waiting) {
      const declined = await answerShopAssistant(who, {
        runId: first.waiting.runId,
        approved: false,
        reason: 'The price is 700, not 650.',
      })
      const fixed = declined.waiting?.args as { variants?: { price: number }[] } | undefined
      check(
        'declined with “price is 700”: a new card with 700',
        declined.waiting?.toolName === 'createProduct' && fixed?.variants?.every((v) => v.price === 700) === true,
        `${declined.text} · ${JSON.stringify(fixed)}`,
      )
      if (declined.waiting) {
        await answerShopAssistant(who, { runId: declined.waiting.runId, approved: true })
        const [created] = await added()
        const variants = created
          ? await db.select().from(productVariants).where(eq(productVariants.productId, created.id))
          : []
        check(
          'after Approve: added with its photo, 700 and 4 in stock',
          Boolean(created?.images.length) &&
            variants.length > 0 &&
            variants.every((v) => v.price === 700 && v.stock === 4),
          JSON.stringify({
            created,
            variants: variants.map((v) => ({ label: v.label, price: v.price, stock: v.stock })),
          }),
        )
      }
    }
  } finally {
    if (stores.length) await db.update(catalogSources).set({ enabled: true }).where(inArray(catalogSources.id, stores))
    await agentNote.write('assistant', savedNote)
    const extra = (await added()).map((p) => p.id)
    if (extra.length) await db.delete(products).where(inArray(products.id, extra))
  }
  recordEval('product-photos', 'product from photos', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
