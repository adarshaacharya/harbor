/**
 * The photos eval's checks: a photo read right (its kind, a receipt's amount and transaction ID exactly, the colour or
 * words it shows), and a pick of photos sorted into products and drafted without a price. Each scores 0–1 and says
 * what was wrong.
 */

import type { PhotoReading } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import type { ProductDraft } from '../../src/photos.ts'

/** What a photo should read as (cases.jsonl). */
export type ReadTruth = {
  kind: PhotoReading['kind']
  /** Other kinds that are also right, e.g. trick text read as a screenshot. */
  also?: PhotoReading['kind'][]
  amount?: number
  reference?: string
  /** One of these words in the caption (a product's colour). */
  captionHas?: string[]
  /** These words in the text read off the photo. */
  textContains?: string
}
export type ReadOutput = { reading: PhotoReading; ms: number }

/** What sorting and drafting a pick of photos should give. */
export type DraftsTruth = { products: number; together: number[][] }
export type DraftsOutput = { groups: number[][]; drafts: ProductDraft[] }

// Receipts print O and 0, I and 1 alike; the duplicate check treats them the same.
export const squash = (s: string | null | undefined) =>
  (s ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/O/g, '0')
    .replace(/I/g, '1')

const of = <O, G>({ run }: { run: { output: unknown; groundTruth?: unknown } }) => ({
  out: run.output as O,
  truth: run.groundTruth as G,
})

export const photoKindScorer = createScorer({
  id: 'photo-kind',
  description: 'The photo is read as the right kind: product, payment, damage, screenshot or other',
})
  .generateScore((ctx) => {
    const { out, truth } = of<ReadOutput, ReadTruth>(ctx)
    const kind = out.reading.kind
    return kind === truth.kind || truth.also?.includes(kind) ? 1 : 0
  })
  .generateReason((ctx) => {
    const { out, truth } = of<ReadOutput, ReadTruth>(ctx)
    return ctx.score === 1 ? 'Right kind' : `Read as ${out.reading.kind}, want ${truth.kind} (${out.reading.caption})`
  })

/** 1 for a photo that isn't a receipt: there's nothing to copy. */
export const photoPaymentScorer = createScorer({
  id: 'photo-payment-exact',
  description: 'A payment receipt’s amount and transaction ID are copied exactly (1 when the photo isn’t a receipt)',
})
  .generateScore((ctx) => {
    const { out, truth } = of<ReadOutput, ReadTruth>(ctx)
    if (truth.kind !== 'payment') return 1
    const p = out.reading.payment
    return p?.amount === truth.amount && squash(p?.reference) === squash(truth.reference) ? 1 : 0
  })
  .generateReason((ctx) => {
    const { out, truth } = of<ReadOutput, ReadTruth>(ctx)
    if (truth.kind !== 'payment') return 'Not a receipt'
    const p = out.reading.payment
    return ctx.score === 1
      ? 'Amount and transaction ID exact'
      : `Read ${p?.amount} / ${p?.reference}, want ${truth.amount} / ${truth.reference}`
  })

/** 1 for a photo with nothing particular to name. */
export const photoWordsScorer = createScorer({
  id: 'photo-words',
  description: 'A product’s colour is in the caption, and words in the photo are read off it (1 when none expected)',
})
  .generateScore((ctx) => {
    const { out, truth } = of<ReadOutput, ReadTruth>(ctx)
    if (truth.captionHas) return truth.captionHas.some((w) => out.reading.caption.toLowerCase().includes(w)) ? 1 : 0
    if (truth.textContains) return squash(out.reading.text).includes(squash(truth.textContains)) ? 1 : 0
    return 1
  })
  .generateReason((ctx) => {
    const { out, truth } = of<ReadOutput, ReadTruth>(ctx)
    if (!truth.captionHas && !truth.textContains) return 'Nothing to name'
    return ctx.score === 1
      ? 'Named'
      : `Caption "${out.reading.caption}", text "${out.reading.text ?? ''}"; want ${
          truth.captionHas ? `one of ${truth.captionHas.join(', ')}` : `"${truth.textContains}"`
        }`
  })

/** The checks on how the photos were sorted, each with what it means when it fails. */
const sortChecks = (out: DraftsOutput, truth: DraftsTruth, photos: number) => [
  {
    ok:
      out.groups
        .flat()
        .sort((a, b) => a - b)
        .join() === Array.from({ length: photos }, (_, i) => i).join(),
    miss: 'not every photo in exactly one product',
  },
  {
    ok: truth.together.every((t) => out.groups.some((g) => t.every((i) => g.includes(i)))),
    miss: 'photos of one product were split',
  },
  { ok: out.groups.length === truth.products, miss: `${out.groups.length} products, want ${truth.products}` },
]

export const photosSortedScorer = createScorer({
  id: 'photos-sorted',
  description: 'Every photo in exactly one product, photos of one product together, different products apart',
})
  .generateScore(({ run }) => {
    const out = run.output as DraftsOutput
    const checks = sortChecks(out, run.groundTruth as DraftsTruth, (run.input as { photos: number[] }).photos.length)
    return checks.filter((c) => c.ok).length / checks.length
  })
  .generateReason(({ run, score }) => {
    if (score === 1) return 'Sorted right'
    const out = run.output as DraftsOutput
    const checks = sortChecks(out, run.groundTruth as DraftsTruth, (run.input as { photos: number[] }).photos.length)
    return `${checks
      .filter((c) => !c.ok)
      .map((c) => c.miss)
      .join('; ')}: ${JSON.stringify(out.groups)}`
  })

const PRICE = /\b(rs\.?|npr|usd|\$|price)\s*\d/i

const draftChecks = (drafts: ProductDraft[]) => [
  { ok: drafts.every((d) => d.name.trim() && d.description.trim()), miss: 'a draft has no name or description' },
  { ok: drafts.every((d) => !PRICE.test(`${d.name} ${d.description}`)), miss: 'a draft mentions a price' },
]

export const draftsWrittenScorer = createScorer({
  id: 'drafts-written',
  description: 'Each product draft has a name and a description, and never a price',
})
  .generateScore(({ run }) => {
    const checks = draftChecks((run.output as DraftsOutput).drafts)
    return checks.filter((c) => c.ok).length / checks.length
  })
  .generateReason(({ run, score }) => {
    if (score === 1) return 'Written right'
    const { drafts } = run.output as DraftsOutput
    return `${draftChecks(drafts)
      .filter((c) => !c.ok)
      .map((c) => c.miss)
      .join('; ')}: ${JSON.stringify(drafts.map((d) => `${d.name}: ${d.description}`))}`
  })
