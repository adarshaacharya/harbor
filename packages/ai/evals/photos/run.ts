/**
 * Photos eval, one Mastra dataset (`photos`) of two kinds of case:
 * - `photos-…`: a customer photo read right: its kind, a payment receipt's amount and transaction ID exactly, a
 *   product's colour, words written in it. Pictures are drawn by make.py (cases.jsonl). One experiment per photo
 *   model, named by the model, with the keys saved in the dev shop: so models can be compared in Studio.
 * - `photo-drafts-…`: the owner's pick of photos (three of the dev shop's own products, the first twice) sorted into
 *   products, each drafted with a name and description and never a price. Runs on the shop's photo model, as the app
 *   does, in its own experiment. Nothing is saved.
 * An inline task (a photo reading needs the photo's bytes and a model, which a dataset doesn't hold).
 *
 *   pnpm --filter @harbor/ai eval photos                         every saved photo model, and the drafts
 *   pnpm --filter @harbor/ai eval photos <provider/model …>      only these models (reading only)
 *   pnpm --filter @harbor/ai eval photos [provider/model …] <case-id …>   only these cases
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { decryptSecret, getAiSettings, getDb, inShop, photoKeyOf, products, sql } from '@harbor/db'
import { PHOTO_PROVIDERS, type PhotoProviderId } from '@harbor/shared'
import { readUpload, sniffImage } from '@harbor/storage'
import { draftProductFromPhotos, groupProductPhotos } from '../../src/index.ts'
import { readPhotoWith } from '../../src/photos.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'
import {
  type DraftsOutput,
  type DraftsTruth,
  draftsWrittenScorer,
  photoKindScorer,
  photoPaymentScorer,
  photosSortedScorer,
  photoWordsScorer,
  type ReadOutput,
  type ReadTruth,
} from './scorers.ts'

type ReadInput = { kind: 'read'; file: string }
type DraftsInput = { kind: 'drafts'; about: string; photos: number[] }

const here = dirname(new URL(import.meta.url).pathname)
type Line = Omit<ReadTruth, 'captionHas' | 'textContains'> & {
  file: string
  caption_has?: string[]
  text_contains?: string
}
const lines: Line[] = readFileSync(join(here, 'cases.jsonl'), 'utf8')
  .split('\n')
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l))

const readCases: EvalCase<ReadInput, ReadTruth>[] = lines.map(({ file, caption_has, text_contains, ...truth }) => ({
  id: `photos-${file
    .replace(/^images\//, '')
    .replace(/\.\w+$/, '')
    .replaceAll('_', '-')}`,
  input: { kind: 'read', file },
  groundTruth: {
    ...truth,
    ...(caption_has ? { captionHas: caption_has } : {}),
    ...(text_contains ? { textContains: text_contains } : {}),
  },
}))
const draftsCases: EvalCase<DraftsInput, DraftsTruth>[] = [
  {
    id: 'photo-drafts-three-products-one-twice',
    input: {
      kind: 'drafts',
      about: 'Photos of three of the shop’s own products of different kinds; the first sent twice',
      photos: [0, 1, 0, 2],
    },
    groundTruth: { products: 3, together: [[0, 2]] },
  },
]

// `provider/model` words pick models; the rest are case ids.
const args = process.argv.slice(2)
const wantedModels = args.filter((a) => a.includes('/') && !a.startsWith('photos-'))
const wantedCases = args.filter((a) => !wantedModels.includes(a))
const pick = (ids: string[]) => (wantedCases.length ? ids.filter((id) => wantedCases.includes(id)) : ids)
const readIds = pick(readCases.map((c) => c.id))
// Naming models only compares readings.
const draftIds = wantedModels.length && !wantedCases.length ? [] : pick(draftsCases.map((c) => c.id))

const db = getDb()
const {
  rows: [row],
} = await db.execute<{ id: string }>(sql`select shop_id as id from ai_settings limit 1`)
if (!row) throw new Error('No shop with AI settings in the dev database')

await inShop(row.id, async () => {
  const dataset = await syncDataset<ReadInput | DraftsInput, ReadTruth | DraftsTruth>(
    'photos',
    'Customer photos read right, and owner photos sorted into product drafts',
    [...readCases, ...draftsCases],
  )
  const settings = await getAiSettings(db)
  const keyFor = (provider: PhotoProviderId) => {
    const k = photoKeyOf({ ...settings, photoProvider: provider, photoKeyEncrypted: null })
    return settings.photoProvider === provider && settings.photoKeyEncrypted
      ? decryptSecret(settings.photoKeyEncrypted)
      : k && decryptSecret(k)
  }

  if (readIds.length) {
    const models = wantedModels.length
      ? wantedModels
      : PHOTO_PROVIDERS.flatMap((p) => (keyFor(p.id) ? p.models.map((m) => `${p.id}/${m}`) : []))
    for (const id of models) {
      const apiKey = keyFor(id.split('/')[0] as PhotoProviderId)
      if (!apiKey) {
        console.log(`${id}: no saved key, skipped`)
        continue
      }
      const model = { id: id as `${string}/${string}`, apiKey }
      const run = await runExperiment<ReadInput, ReadOutput, ReadTruth>({
        eval: 'photos',
        label: id,
        dataset,
        cases: readIds,
        task: async ({ input }) => {
          const started = Date.now()
          const reading = await readPhotoWith(model, {
            bytes: readFileSync(join(here, input.file)),
            mimeType: 'image/jpeg',
          })
          return { reading, ms: Date.now() - started }
        },
        scorers: [photoKindScorer, photoPaymentScorer, photoWordsScorer],
        describe: (o) => `${o.reading.kind}: ${o.reading.caption}`,
      })
      // The comparison the old log gave: each check's count, and how long a photo takes.
      const count = (scorer: string, of: (t: ReadTruth) => boolean) => {
        const rs = run.results.filter((r) => of(r.groundTruth as ReadTruth))
        return `${rs.filter((r) => r.scores[scorer] === 1).length}/${rs.length}`
      }
      const read = run.results.flatMap((r) => (r.output ? [r.output.ms] : []))
      console.log(
        `${id}: kind ${count('photo-kind', () => true)} · payments exact ${count('photo-payment-exact', (t) => t.kind === 'payment')} · caption/text ${count('photo-words', (t) => Boolean(t.captionHas || t.textContains))} · ${Math.round(read.reduce((a, b) => a + b, 0) / Math.max(read.length, 1))} ms each`,
      )
    }
  }

  if (draftIds.length) {
    const label =
      settings.photoProvider && settings.photoModel ? `${settings.photoProvider}/${settings.photoModel}` : ''
    if (!label) throw new Error('The dev shop has no photo model set up')
    await runExperiment<DraftsInput, DraftsOutput, DraftsTruth>({
      eval: 'photos',
      label: `drafts · ${label}`,
      dataset,
      cases: draftIds,
      task: async ({ input }) => {
        // Different kinds of product, one photo each.
        const picked = await db
          .select({ name: products.name, image: sql<string>`${products.images}[1]` })
          .from(products)
          .where(sql`cardinality(${products.images}) > 0 and ${products.active}`)
          .orderBy(products.category, products.name)
        const distinct = [...new Map(picked.map((p) => [p.name.split(' ')[0], p])).values()]
        const kinds = Math.max(...input.photos) + 1
        if (distinct.length < kinds) throw new Error(`The dev shop needs ${kinds} products with photos`)
        const shots = await Promise.all(
          distinct.slice(0, kinds).map(async (p) => {
            const { bytes } = await readUpload(p.image)
            return { bytes, mimeType: sniffImage(bytes) ?? 'image/jpeg' }
          }),
        )
        const photos = input.photos.flatMap((i) => (shots[i] ? [shots[i]] : []))
        const groups = await groupProductPhotos(db, photos)
        const drafts = await Promise.all(
          groups.map((g) =>
            draftProductFromPhotos(
              db,
              g.flatMap((i) => (photos[i] ? [photos[i]] : [])),
              [],
            ),
          ),
        )
        return { groups, drafts }
      },
      scorers: [photosSortedScorer, draftsWrittenScorer],
      gates: ['photos-sorted', 'drafts-written'],
    })
  }
})
process.exit(0)
