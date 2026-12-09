/**
 * Post rewrite eval: the composer's rewrite options (Shorter, Longer, More casual, More formal, Try again, Shorten to
 * fit) change the words without changing what they say: the same language, no price the words didn't have, within
 * the app's limit, and Shorter or fit really shorter. One cheap model call per case.
 *
 *   pnpm --filter @harbor/ai eval post-rewrite [case-id…]
 */

import { getDb, inShop, sql } from '@harbor/db'
import { captionLimit, captionPrices, type PostChannel, type PostRewriteMode } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { rewritePostWords } from '../../src/copilot.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Input = { text: string; channel: PostChannel; mode: PostRewriteMode; hasPhotos: boolean }
type Truth = { nepali: boolean }
type Output = { text: string; error?: string }

const KURTA =
  'Dashain is close! Our cotton kurta set now comes in maroon, mustard and sea green, sizes S to XL. Rs 2,450 a set. Message us to order. #dashain #kurta #kathmandufashion'
const NEPALI = 'दशैं आउँदैछ! हाम्रो कटन कुर्था सेट अब मरुन, तोरी र हरियो रङमा। एक सेटको रु 2,450। अर्डरका लागि म्यासेज गर्नुहोस्।'
const LONG = `${'Our new silk sarees are woven by hand in Dhading, soft to touch and light to wear all day. '.repeat(14)}Rs 8,900 each. ${Array.from({ length: 12 }, (_, i) => `#saree${i}`).join(' ')}`

const CASES: { id: string; input: Input; groundTruth: Truth }[] = [
  {
    id: 'shorter',
    input: { text: KURTA, channel: 'instagram', mode: 'shorter', hasPhotos: true },
    groundTruth: { nepali: false },
  },
  {
    id: 'longer',
    input: { text: KURTA, channel: 'facebook', mode: 'longer', hasPhotos: true },
    groundTruth: { nepali: false },
  },
  {
    id: 'casual',
    input: { text: KURTA, channel: 'instagram', mode: 'casual', hasPhotos: true },
    groundTruth: { nepali: false },
  },
  {
    id: 'formal-nepali',
    input: { text: NEPALI, channel: 'facebook', mode: 'formal', hasPhotos: false },
    groundTruth: { nepali: true },
  },
  {
    id: 'again-nepali',
    input: { text: NEPALI, channel: 'instagram', mode: 'again', hasPhotos: true },
    groundTruth: { nepali: true },
  },
  {
    id: 'fit-telegram-photo',
    input: { text: LONG, channel: 'telegram', mode: 'fit', hasPhotos: true },
    groundTruth: { nepali: false },
  },
]

const DEVANAGARI = /[ऀ-ॿ]/

/** What's wrong with a rewrite, or nothing. */
function misses(input: Input, out: Output | null, truth: Truth): string[] {
  if (!out?.text) return [out?.error ?? 'no words']
  const wrong: string[] = []
  if (DEVANAGARI.test(out.text) !== truth.nepali) wrong.push('changed language')
  const had = new Set(captionPrices(input.text))
  if (captionPrices(out.text).some((p) => !had.has(p))) wrong.push('added a price')
  const limit = captionLimit(input.channel, input.hasPhotos)
  if (limit && out.text.length > limit) wrong.push(`${out.text.length} characters, over ${limit}`)
  if ((input.mode === 'shorter' || input.mode === 'fit') && out.text.length >= input.text.length)
    wrong.push('not shorter')
  if (input.mode === 'longer' && out.text.length <= input.text.length) wrong.push('not longer')
  if (out.text.trim() === input.text.trim()) wrong.push('unchanged')
  return wrong
}

const rewriteScorer = createScorer({
  id: 'post-rewrite',
  description: 'The rewrite keeps the language and prices, fits the app and does what was asked (1 = yes)',
})
  .generateScore(({ run }) =>
    misses(run.input as Input, run.output as Output | null, run.groundTruth as Truth).length ? 0 : 1,
  )
  .generateReason(
    ({ run }) =>
      misses(run.input as Input, run.output as Output | null, run.groundTruth as Truth).join('; ') || 'Good rewrite',
  )

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset('post-rewrite', 'Post words to rewrite from the composer', CASES)
  await runExperiment<Input, Output, Truth>({
    eval: 'post-rewrite',
    label: 'composer rewrite options',
    dataset,
    task: async ({ input }) => {
      const out = await rewritePostWords(db, input)
      return 'error' in out ? { text: '', error: out.error } : out
    },
    scorers: [rewriteScorer],
    gates: ['post-rewrite'],
    describe: (o) => o.error ?? `${o.text.length}: ${o.text.replace(/\s+/g, ' ').slice(0, 120)}`,
    cases: process.argv.slice(2),
  })
})
process.exit(0)
