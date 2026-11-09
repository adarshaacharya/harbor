/**
 * Products from many photos eval: the photo model sorts a pick of photos into products (two photos of one product
 * together, different products apart, every photo once) and drafts each with a name and description, never a
 * price. Uses photos of the dev shop's own products; nothing is saved.
 *
 *   pnpm --filter @omni/ai eval photo-drafts
 */
import { getDb, inShop, products, sql } from '@omni/db'
import { readUpload, sniffImage } from '@omni/storage'
import { draftProductFromPhotos, groupProductPhotos } from '../../src/index.ts'
import { recordEval } from '../lib.ts'

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where photo_model is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a photo model set up')

await inShop(shop.id, async () => {
  // Different kinds of product, one photo each.
  const picked = await db
    .select({ name: products.name, image: sql<string>`${products.images}[1]` })
    .from(products)
    .where(sql`cardinality(${products.images}) > 0 and ${products.active}`)
    .orderBy(products.category, products.name)
  const distinct = [...new Map(picked.map((p) => [p.name.split(' ')[0], p])).values()].slice(0, 3)
  if (distinct.length < 3) throw new Error('The dev shop needs 3 products with photos')
  const photo = async (path: string) => {
    const { bytes } = await readUpload(path)
    return { bytes, mimeType: sniffImage(bytes) ?? 'image/jpeg' }
  }
  const [a, b, c] = await Promise.all(distinct.map((p) => photo(p.image)))
  if (!a || !b || !c) throw new Error('Could not read the photos')
  // The first product twice (as an owner sends two shots of one item), the others once, shuffled.
  const photos = [a, b, a, c]

  let passed = 0
  let total = 0
  const check = (name: string, ok: boolean, detail = '') => {
    total++
    if (ok) passed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
  }

  console.log(`# Products from photos eval · ${distinct.map((p) => p.name).join(', ')}\n`)
  const groups = await groupProductPhotos(db, photos)
  check('every photo in exactly one product', groups.flat().sort().join() === '0,1,2,3', JSON.stringify(groups))
  check(
    'two photos of one product go together',
    groups.some((g) => g.includes(0) && g.includes(2)),
    JSON.stringify(groups),
  )
  check('three products', groups.length === 3, JSON.stringify(groups))

  const drafts = await Promise.all(
    groups.map((g) =>
      draftProductFromPhotos(
        db,
        g.flatMap((i) => (photos[i] ? [photos[i]] : [])),
        [],
      ),
    ),
  )
  check(
    'each draft has a name and a description',
    drafts.every((d) => d.name.trim() && d.description.trim()),
  )
  check(
    'no draft mentions a price',
    drafts.every((d) => !/\b(rs\.?|npr|usd|\$|price)\s*\d/i.test(`${d.name} ${d.description}`)),
    JSON.stringify(drafts.map((d) => d.description)),
  )
  recordEval('photo-drafts', 'products from many photos', passed, total)
  console.log(`\n${passed}/${total} passed`)
})
process.exit(0)
