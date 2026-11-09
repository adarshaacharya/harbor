/**
 * Shop page eval: asked to arrange the public shop page, the Operations agent proposes the change on an Approve
 * card (put a product first, hide one, write an intro) and saves nothing before Approve; asked whether Google and
 * ChatGPT can find the products, it checks the listings and names what to fix. The page settings and
 * the assistant's memory note are put back afterwards.
 *
 *   pnpm --filter @omni/ai eval shop-page
 */
import { eq, getDb, inShop, members, products, sql, users, workspaceSettings } from '@omni/db'
import { agentNote, askShopAssistant } from '../../src/index.ts'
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

console.log('# Shop page eval\n')
await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const who = {
    userId: owner.id,
    userName: owner.name,
    role: 'owner',
    chat: 'eval',
    queue: { send: async () => undefined },
  }
  const [first, second] = await db
    .select({ name: products.name })
    .from(products)
    .where(eq(products.active, true))
    .limit(2)
  if (!first || !second) throw new Error('The dev shop needs two active products')
  const [saved] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
  const savedNote = await agentNote.read('assistant')
  const ask = async (text: string) => {
    await agentNote.write('assistant', '')
    return askShopAssistant([{ role: 'user', content: text }], who)
  }
  const cardText = (r: Awaited<ReturnType<typeof ask>>) => JSON.stringify(r.waiting?.card ?? {}).toLowerCase()

  try {
    const lead = await ask(`On my shop page, show ${first.name} first.`)
    check(
      'Put a product first: a shop page card naming it',
      /update.?shop.?page/i.test(lead.waiting?.toolName ?? '') && cardText(lead).includes(first.name.toLowerCase()),
      `${lead.tools.join(',')} · ${lead.waiting?.toolName} · ${cardText(lead)} · ${lead.text}`,
    )
    const hide = await ask(`Hide ${second.name} from my shop page.`)
    check(
      'Hide a product: a card with it under Hide',
      /update.?shop.?page/i.test(hide.waiting?.toolName ?? '') && /hide/.test(cardText(hide)),
      `${hide.tools.join(',')} · ${hide.waiting?.toolName} · ${cardText(hide)} · ${hide.text}`,
    )
    const intro = await ask('Write a short friendly intro for my shop page.')
    check(
      'Write an intro: a card with the new intro',
      /update.?shop.?page/i.test(intro.waiting?.toolName ?? '') && /intro/.test(cardText(intro)),
      `${intro.tools.join(',')} · ${intro.waiting?.toolName} · ${cardText(intro)} · ${intro.text}`,
    )
    const found = await ask('Can Google and ChatGPT find my products? What should I fix?')
    check(
      'Findability: checks the listings and names what to fix',
      found.tools.some((t) => /check.?listings/i.test(t)) && /photo|description|categor|name/i.test(found.text),
      `${found.tools.join(',')} · ${found.text}`,
    )
    const [after] = await db.select({ page: workspaceSettings.shopPage }).from(workspaceSettings)
    check('Nothing changes before Approve', JSON.stringify(after?.page) === JSON.stringify(saved?.page))
  } finally {
    await db.update(workspaceSettings).set({ shopPage: saved?.page ?? {} })
    await agentNote.write('assistant', savedNote)
  }
})
recordEval('shop-page', 'shop page', passed, total)
console.log(`\n${passed}/${total} passed`)
process.exit(0)
