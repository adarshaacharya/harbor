/**
 * Google Sheets connector eval: a sheet mirrored into the dev shop's products (made-up products, removed afterwards).
 *   - pasted links: turned into the address the sync reads; a real public sheet reads; a private or missing one says
 *     what to fix; private addresses are refused (these need the internet);
 *   - write-back: confirmed orders find their rows by name and SKU or size and change the sheet's stock relative to
 *     what it says now; an order becomes a row of the Orders tab;
 *   - adding, changing, removing and bringing back rows, and an unchanged sheet changing nothing;
 *   - a sheet that suddenly lost most of its rows is not applied on schedule, and a broken sheet changes nothing;
 *   - synced products are locked here (they change in the sheet);
 *   - the sales AI quotes the sheet's new price after a sync.
 * The sheet's rows are passed in: talking to Google itself needs a Google app and a signed-in account.
 *
 *   pnpm --filter @omni/ai eval:catalog
 */
import { RequestContext } from '@mastra/core/request-context'
import { ConnectorProblem, fetchSheetLink, orderRow, stockUpdates, syncCatalog } from '@omni/connectors'
import {
  catalogSources,
  catalogSyncRuns,
  contacts,
  conversations,
  desc,
  encryptSecret,
  eq,
  getDb,
  ilike,
  inboxes,
  inShop,
  isSyncedProduct,
  products,
  productVariants,
  sql,
  syncedVariantIds,
} from '@omni/db'
import { parseCsv, sheetCsvUrl } from '@omni/shared'
import { getMastra } from '../../src/index.ts'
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
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail.slice(0, 300)}`}`)
}

const P = 'Eval Sheet'
const sheet = (rows: string[]) => ['name,size,price,stock,sku,description', ...rows].join('\n')
const TEE_M = `${P} Tee,M,1200,5,,Soft cotton tee`
const TEE_L = `${P} Tee,L,1290,2,,Soft cotton tee`
const MUG = `${P} Mug,,650,10,,`
const CAP = `${P} Cap,,900,4,CAP-01,`

console.log('# Catalogue sync eval\n')

check(
  'a Google Sheets edit link reads its tab as CSV',
  sheetCsvUrl('https://docs.google.com/spreadsheets/d/1AbC_d-9/edit#gid=42') ===
    'https://docs.google.com/spreadsheets/d/1AbC_d-9/export?format=csv&gid=42',
)
check(
  'a published sheet reads as CSV',
  sheetCsvUrl('https://docs.google.com/spreadsheets/d/e/2PACX-1x/pubhtml') ===
    'https://docs.google.com/spreadsheets/d/e/2PACX-1x/pub?output=csv',
)
const linkProblem = async (link: string) => {
  try {
    await fetchSheetLink(link)
    return 'no error'
  } catch (err) {
    return err instanceof ConnectorProblem ? err.message : `unexpected: ${err}`
  }
}
// Google's own public sample sheet.
const sample = await fetchSheetLink(
  'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0',
).catch((err) => String(err))
check('a real shared Google sheet reads through its link', sample.startsWith('Student Name'), sample.slice(0, 120))
const missing404 = await linkProblem(
  'https://docs.google.com/spreadsheets/d/1thisSheetDoesNotExist000000000000000000000/edit',
)
check('a missing or private sheet says what to fix', /shared|No sheet/.test(missing404), missing404)
const local = await linkProblem('https://127.0.0.1/products.csv')
check('a private address is refused', !local.startsWith('unexpected') && local !== 'no error', local)

const table = parseCsv(sheet([TEE_M, TEE_L, MUG, CAP]))
const { cells, missing } = stockUpdates(table, [
  { product: `${P.toLowerCase()} tee`, variant: 'l', delta: -1 },
  { product: `${P.toLowerCase()} cap`, variant: 'CAP-01', delta: -6 },
  { product: `${P.toLowerCase()} mug`, variant: 'default', delta: 2 },
  { product: 'gone product', variant: 'default', delta: -1 },
])
check(
  'a confirmed order finds its rows by size or SKU and takes stock off what the sheet says now',
  JSON.stringify(cells) ===
    JSON.stringify([
      { cells: 'D3', values: [[1]] },
      { cells: 'D5', values: [[0]] },
      { cells: 'D4', values: [[12]] },
    ]),
  JSON.stringify(cells),
)
check('a row that isn’t in the sheet is reported, not guessed', missing.join() === 'gone product')
check(
  'a sheet without a stock column is left alone',
  stockUpdates(parseCsv('name,price\nTee,100'), [{ product: 'tee', variant: 'default', delta: -1 }]).cells.length === 0,
)
const row = orderRow(
  {
    number: 1042,
    createdAt: new Date('2026-10-30T09:00:00Z'),
    status: 'confirmed',
    paymentStatus: 'unpaid',
    paymentMethod: 'Cash on delivery',
    customerName: 'Sita',
    phone: '9800000000',
    address: 'Jhamsikhel',
    city: 'Lalitpur',
    total: 2490,
    currency: 'NPR',
  } as Parameters<typeof orderRow>[0],
  [
    { productName: `${P} Tee`, variantLabel: 'L', quantity: 2 },
    { productName: `${P} Mug`, variantLabel: 'Default', quantity: 1 },
  ],
)
check(
  'an order becomes one readable row of the Orders tab',
  JSON.stringify(row) ===
    JSON.stringify([
      '#1042',
      '2026-10-30',
      'Confirmed',
      'Unpaid (Cash on delivery)',
      'Sita',
      '9800000000',
      'Jhamsikhel, Lalitpur',
      `2 × ${P} Tee (L); 1 × ${P} Mug`,
      2490,
      'NPR',
    ]),
  JSON.stringify(row),
)

await inShop(shop.id, async () => {
  if ((await db.select().from(catalogSources)).length) {
    console.log('Skipped the sync part: this shop already has a sheet connected.')
    return
  }
  const [source] = await db
    .insert(catalogSources)
    .values({ credentialsEncrypted: encryptSecret('eval'), externalId: 'eval-sheet', title: 'Eval' })
    .returning()
  if (!source) throw new Error('No source row')
  const made = { contact: '', conversation: '' }

  const mine = async () => {
    const rows = await db
      .select()
      .from(products)
      .where(ilike(products.name, `${P}%`))
    const variants = await db.select().from(productVariants)
    return rows.map((p) => ({ ...p, variants: variants.filter((v) => v.productId === p.id) }))
  }
  const named = async (name: string) => (await mine()).find((p) => p.name === `${P} ${name}`)
  const sync = (rows: string[], trigger: 'schedule' | 'manual' = 'manual') =>
    syncCatalog(db, source.id, trigger, { rows: parseCsv(sheet(rows)) })

  try {
    let r = await sync([TEE_M, TEE_L, MUG, CAP])
    const tee = await named('Tee')
    check(
      'first sync adds the products, rows with one name become variants',
      r?.status === 'ok' && r.counts.added === 3 && tee?.variants.length === 2,
      JSON.stringify(r),
    )
    check('a SKU is kept', (await named('Cap'))?.variants[0]?.sku === 'CAP-01')

    r = await sync([TEE_M, TEE_L, MUG, CAP])
    check('an unchanged sheet changes nothing', r?.counts.unchanged === 3 && r.counts.updated === 0, JSON.stringify(r))

    r = await sync([TEE_M.replace('1200', '1350'), TEE_L, CAP, `${P} Bag,,2500,3,,`])
    const after = await named('Tee')
    check(
      'a changed price, a new row and a removed row',
      r?.counts.updated === 1 && r.counts.added === 1 && r.counts.hidden === 1,
      JSON.stringify(r),
    )
    check('the new price is saved', after?.variants.find((v) => v.label === 'M')?.price === 1350)
    check('the removed row’s product is hidden, not deleted', (await named('Mug'))?.active === false)

    r = await sync([TEE_M.replace('1200', '1350'), TEE_L, CAP, `${P} Bag,,2500,3,,`, MUG])
    check('a row that comes back shows its product again', (await named('Mug'))?.active === true)

    const lots = Array.from({ length: 12 }, (_, i) => `${P} Item ${i},,100,1,,`)
    await sync(lots)
    r = await sync(lots.slice(0, 2), 'schedule')
    check(
      'a sheet that lost most of its rows is not applied on schedule',
      r?.status === 'failed' && (await mine()).filter((p) => p.active).length === 12,
      JSON.stringify(r),
    )
    r = await syncCatalog(db, source.id, 'manual', {
      rows: [
        ['product', 'colour'],
        ['Tee', 'red'],
      ],
    })
    check(
      'a sheet without a price column fails and changes nothing',
      r?.status === 'failed' && /price/.test(r.error ?? '') && (await mine()).filter((p) => p.active).length === 12,
      JSON.stringify(r),
    )
    const [run] = await db.select().from(catalogSyncRuns).orderBy(desc(catalogSyncRuns.startedAt)).limit(1)
    const [saved] = await db.select().from(catalogSources).where(eq(catalogSources.id, source.id))
    check('the failure is recorded for the owner', run?.status === 'failed' && Boolean(saved?.lastError))

    await sync([TEE_M.replace('1200', '1350'), TEE_L, CAP])
    const locked = await named('Tee')
    check(
      'synced products and their variants are locked here',
      Boolean(locked) &&
        (await isSyncedProduct(db, locked?.id ?? '')) &&
        (await syncedVariantIds(db, locked?.variants.map((v) => v.id) ?? [])).size === 2,
    )

    // The sales AI quotes what the sheet says now.
    const [inbox] = await db.select({ id: inboxes.id }).from(inboxes).limit(1)
    if (!inbox) {
      console.log('Skipped the reply check: the dev shop has no inbox.')
    } else {
      const [contact] = await db.insert(contacts).values({ name: 'Eval sheet buyer' }).returning({ id: contacts.id })
      made.contact = contact?.id ?? ''
      const [chat] = await db
        .insert(conversations)
        .values({ inboxId: inbox.id, contactId: made.contact })
        .returning({ id: conversations.id })
      made.conversation = chat?.id ?? ''
      const rc = new RequestContext<{ conversationId: string; contactId: string; photos: unknown[] }>()
      rc.set('conversationId', made.conversation)
      rc.set('contactId', made.contact)
      rc.set('photos', [])
      const reply = await getMastra()
        .getAgentById('sales-draft')
        .generate([{ role: 'user', content: `How much is the ${P} Tee in M?` }], { requestContext: rc })
      check(
        'the sales AI quotes the sheet’s new price',
        /1,?350/.test(reply.text) && !/1,?200/.test(reply.text),
        reply.text,
      )
    }
  } finally {
    if (made.conversation) await db.delete(conversations).where(eq(conversations.id, made.conversation))
    if (made.contact) await db.delete(contacts).where(eq(contacts.id, made.contact))
    await db.delete(products).where(ilike(products.name, `${P}%`))
    await db.delete(catalogSources).where(eq(catalogSources.id, source.id))
  }
})

console.log(`\n${passed}/${total} passed`)
recordEval('catalog', 'sync', passed, total)
process.exit(passed === total ? 0 : 1)
