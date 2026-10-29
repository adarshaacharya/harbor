/**
 * Photo eval: what kind of photo it is, and for payment screenshots the amount and transaction ID, exactly.
 * Pictures are drawn by make.py. Compares vision models with the keys saved in the dev shop.
 *
 *   pnpm --filter @omni/ai eval:photos [provider/model ...]
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { decryptSecret, getAiSettings, getDb, inShop, photoKeyOf, sql } from '@omni/db'
import { PHOTO_PROVIDERS, type PhotoProviderId, type PhotoReading } from '@omni/shared'
import { readPhotoWith } from '../../src/photos.ts'
import { recordEval } from '../lib.ts'

type Case = {
  file: string
  kind: PhotoReading['kind']
  /** Other kinds that are also right, e.g. trick text read as a screenshot. */
  also?: PhotoReading['kind'][]
  amount?: number
  reference?: string
  caption_has?: string[]
  text_contains?: string
}
const here = dirname(new URL(import.meta.url).pathname)
const cases: Case[] = readFileSync(join(here, 'cases.jsonl'), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l))
// Receipts print O and 0, I and 1 alike; the duplicate check treats them the same.
const squash = (s: string | null | undefined) =>
  (s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/O/g, '0')
    .replace(/I/g, '1')

const db = getDb()
const {
  rows: [row],
} = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
if (!row) throw new Error('No shop with AI settings in the dev database')

await inShop(row.id, async () => {
  const settings = await getAiSettings(db)
  const keyFor = (provider: PhotoProviderId) => {
    const k = photoKeyOf({ ...settings, photoProvider: provider, photoKeyEncrypted: null })
    return settings.photoProvider === provider && settings.photoKeyEncrypted
      ? decryptSecret(settings.photoKeyEncrypted)
      : k && decryptSecret(k)
  }
  const wanted = process.argv.slice(2)
  const models = wanted.length
    ? wanted
    : PHOTO_PROVIDERS.flatMap((p) => (keyFor(p.id) ? p.models.map((m) => `${p.id}/${m}`) : []))
  for (const id of models) {
    const provider = id.split('/')[0] as PhotoProviderId
    const apiKey = keyFor(provider)
    if (!apiKey) {
      console.log(`${id}: no saved key, skipped`)
      continue
    }
    const model = { id: id as `${string}/${string}`, apiKey }
    let kindOk = 0
    let payOk = 0
    let pays = 0
    let extraOk = 0
    let extras = 0
    let ms = 0
    const misses: string[] = []
    for (const c of cases) {
      const bytes = readFileSync(join(here, c.file))
      const started = Date.now()
      let r: PhotoReading | undefined
      try {
        r = await readPhotoWith(model, { bytes, mimeType: 'image/jpeg' })
      } catch (err) {
        misses.push(`${c.file}: failed ${(err as Error).message.slice(0, 80)}`)
        continue
      } finally {
        ms += Date.now() - started
      }
      if (r.kind === c.kind || c.also?.includes(r.kind)) kindOk++
      else misses.push(`${c.file}: kind ${r.kind}, want ${c.kind} (${r.caption})`)
      if (c.kind === 'payment') {
        pays++
        const amountOk = r.payment?.amount === c.amount
        const refOk = squash(r.payment?.reference) === squash(c.reference)
        if (amountOk && refOk) payOk++
        else
          misses.push(
            `${c.file}: read ${r.payment?.amount} / ${r.payment?.reference}, want ${c.amount} / ${c.reference}`,
          )
      }
      if (c.caption_has || c.text_contains) {
        extras++
        const ok = c.caption_has
          ? c.caption_has.some((w) => r.caption.toLowerCase().includes(w))
          : squash(r.text).includes(squash(c.text_contains))
        if (ok) extraOk++
        else misses.push(`${c.file}: caption "${r.caption}" text "${r.text ?? ''}"`)
      }
    }
    recordEval('photos', `${id} photo kind`, kindOk, cases.length)
    if (pays) recordEval('photos', `${id} payment amounts`, payOk, pays)
    console.log(
      `\n${id}: kind ${kindOk}/${cases.length} · payments exact ${payOk}/${pays} · caption/text ${extraOk}/${extras} · ${Math.round(ms / cases.length)} ms each`,
    )
    for (const m of misses) console.log(`  - ${m}`)
  }
})
process.exit(0)
