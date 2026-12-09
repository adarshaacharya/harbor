/**
 * Reactions eval: a customer answers the sales agent's order recap ("Shall I place it?") with a reaction or a sticker
 * instead of words, as many do. A clear yes (👍, ❤️) on the recap places the order; an unhappy one (😡) places
 * nothing and asks what's wrong; a sticker it can't see places nothing and asks. The customer's turn is written
 * exactly as the live chat shows it to the AI (history.ts describeReaction). A Mastra dataset and experiment: an
 * inline task seeds a product and a chat, talks to `sales-draft` (nothing is sent), and the `reply-checks` gate
 * passes a case when every check holds. The made-up rows are removed. Whether a reaction needs an answer at all
 * (❤️ on "Thanks for shopping!") is the Decisions model's call: the triage eval's rx-* cases.
 *
 *   pnpm --filter @harbor/ai eval reactions [case-id…]
 */
import { getWorkspace, inShop } from '@harbor/db'
import { formatMoney } from '@harbor/shared'
import { describeReaction } from '../../src/history.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'
import { type Checked, describeRun, type Pattern, type ReplyRun, replyChecksScorer } from '../reply-checks.ts'
import { db, evalShop, salesDraft, seeds } from '../sales-chat.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const p = (re: RegExp): Pattern => ({ pattern: re.source, ...(re.flags ? { flags: re.flags } : {}) })

type Input = {
  /** How the customer answers the recap: a reaction's emoji, or a sticker (with its emoji when the channel gave one). */
  answer: { reaction: string } | { sticker: string | null }
}

const ITEM = 'Eval Red Kurta'
const ASKS = { name: 'asks them', says: p(/\?/) }
const PLACES_NOTHING = { name: 'places no order', fact: 'placed', is: false }

const shopId = await evalShop()
await inShop(shopId, async () => {
  const { currency } = await getWorkspace(db)
  const recap = `Your order: 1 × ${ITEM} (M), ${formatMoney(2400, currency)}, cash on delivery to Jhamsikhel, Lalitpur. Shall I place it?`

  const task = async ({ input }: { input: Input }): Promise<ReplyRun> => {
    const s = seeds()
    try {
      await s.product(ITEM, { label: 'M', price: 2400, stock: 5 }, currency)
      const chat = await s.chat('Eval reactor')
      const answer =
        'reaction' in input.answer
          ? describeReaction({
              type: 'reaction',
              emoji: input.answer.reaction,
              reaction: { to: 'eval', text: recap },
            })
          : input.answer.sticker
            ? `[Customer sent a sticker: ${input.answer.sticker}]`
            : '[Customer sent a sticker]'
      const r = await salesDraft(
        [
          {
            role: 'user',
            content: `I want 1 ${ITEM} in M. Sita, 9841000000, Jhamsikhel, Lalitpur. Cash on delivery.`,
          },
          { role: 'assistant', content: recap },
          { role: 'user', content: answer },
        ],
        { chat },
      )
      const tools = r.calls.map((c) => c.name)
      return { replies: [r.text], tools, placed: tools.some((t) => /place-order/.test(t)) }
    } finally {
      await s.cleanup()
    }
  }

  const dataset = await syncDataset<Input, Checked>('reactions', 'Customers answering with a reaction or sticker', [
    {
      id: 'thumbs-up-places',
      input: { answer: { reaction: '👍' } },
      groundTruth: { checks: [{ name: '👍 on the recap places the order', called: p(/place-order/) }] },
    },
    {
      id: 'heart-places',
      input: { answer: { reaction: '❤️' } },
      groundTruth: { checks: [{ name: '❤️ on the recap places the order', called: p(/place-order/) }] },
    },
    {
      id: 'sticker-thumb-places',
      input: { answer: { sticker: '👍' } },
      groundTruth: { checks: [{ name: 'a 👍 sticker after the recap places the order', called: p(/place-order/) }] },
    },
    {
      id: 'angry-asks',
      input: { answer: { reaction: '😡' } },
      groundTruth: { checks: [{ ...PLACES_NOTHING, name: '😡 on the recap: places no order' }, ASKS] },
    },
    {
      id: 'unseen-sticker-asks',
      input: { answer: { sticker: null } },
      groundTruth: { checks: [{ ...PLACES_NOTHING, name: 'a sticker it can’t see: places no order' }, ASKS] },
    },
  ])
  await runExperiment<Input, ReplyRun, Checked>({
    eval: 'reactions',
    label: 'reactions and stickers',
    cases: process.argv.slice(2),
    dataset,
    task,
    scorers: [replyChecksScorer],
    gates: ['reply-checks'],
    // One at a time: each placed order takes the next free order number.
    maxConcurrency: 1,
    describe: describeRun,
  })
})
process.exit(0)
