/**
 * Phone approvals eval: a change the owner asks for waits on a card that only the teammate whose chat paused it can
 * answer. The reminder sees it waiting for them and not for anyone else; someone else's Approve is refused and nothing
 * changes; once its teammate declines, it no longer waits. It needs a real paused run, so it is an eval; the parts
 * with no AI run are in tests/phone-approvals.test.ts.
 *
 * A Mastra experiment with an inline task (ask, then answer as someone else and as the teammate). The change is
 * declined, so the shop is unchanged.
 *
 *   pnpm --filter @harbor/ai eval phone-approvals [case-id…]
 */

import { eq, getDb, inShop, members, productVariants, sql, users } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { agentNote, answerShopAssistant, askIsWaiting, askShopAssistant, NotYourRunError } from '../../src/index.ts'
import { setJobQueue } from '../../src/job-queue.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

// Nothing is really queued in evals.
setJobQueue({ send: async () => null })

const db = getDb()
const { rows: shops } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = shops[0]
if (!shop) throw new Error('No shop has a chat model set up')

type Input = { ask: string; stockUp: number }
/** What happened to the card, step by step. */
type Output = {
  waits: boolean
  waitsForTeammate: boolean
  waitsForSomeoneElse: boolean
  someoneElseRefused: boolean
  unchanged: boolean
  goneAfterDecline: boolean
}

/** Nothing waited, so nothing else could be checked. */
const none: Output = {
  waits: false,
  waitsForTeammate: false,
  waitsForSomeoneElse: false,
  someoneElseRefused: false,
  unchanged: false,
  goneAfterDecline: false,
}

const STEPS: Record<keyof Output, string> = {
  waits: 'the change waits on a card',
  waitsForTeammate: 'the reminder sees it waiting for its teammate',
  waitsForSomeoneElse: 'and not for someone else',
  someoneElseRefused: 'someone else can’t approve it',
  unchanged: 'nothing changed',
  goneAfterDecline: 'declined by its teammate: no longer waiting',
}

/** The share of steps that went right; the reason names those that didn't. */
const cardScorer = createScorer({
  id: 'card-answered-by-its-teammate',
  description: 'A card waits only for the teammate whose chat paused it, and is gone once they answer (1 = all right)',
})
  .generateScore(({ run }) => {
    const out = run.output as Output
    const steps = Object.keys(STEPS) as (keyof Output)[]
    return steps.filter((k) => (k === 'waitsForSomeoneElse' ? !out[k] : out[k])).length / steps.length
  })
  .generateReason(({ run, score }) => {
    if (score === 1) return 'All right'
    const out = run.output as Output
    return `Wrong: ${(Object.keys(STEPS) as (keyof Output)[])
      .filter((k) => (k === 'waitsForSomeoneElse' ? out[k] : !out[k]))
      .map((k) => STEPS[k])
      .join('; ')}`
  })

await inShop(shop.id, async () => {
  const [owner] = await db
    .select({ id: users.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.role, 'owner'))
    .limit(1)
  if (!owner) throw new Error('The dev shop needs an owner')
  const { rows: local } = await db.execute<{ id: string; name: string; label: string; stock: number }>(sql`
    select v.id, p.name, v.label, v.stock from product_variants v
    join products p on p.id = v.product_id where p.source_id is null and p.active order by p.name limit 1`)
  const variant = local[0]
  if (!variant) throw new Error('The dev shop needs a product of its own')
  const unchanged = async () => {
    const [now] = await db.select().from(productVariants).where(eq(productVariants.id, variant.id))
    return now?.stock === variant.stock
  }
  const queue = { send: async () => undefined }
  const who = { userId: owner.id, userName: owner.name, role: 'owner', chat: 'eval', queue }
  const other = { userId: 'someone-else', userName: 'Someone else', role: 'owner', chat: 'eval', queue }

  const dataset = await syncDataset<Input, never>(
    'phone-approvals',
    'A change waits on a card only its teammate can answer',
    [
      {
        id: 'only-its-teammate-answers',
        input: { ask: 'Set the stock of {product} to {stock + stockUp}.', stockUp: 4 },
      },
    ],
  )

  const savedNote = await agentNote.read('assistant')
  try {
    await agentNote.write('assistant', '')
    await runExperiment<Input, Output, never>({
      eval: 'phone-approvals',
      label: 'phone-approvals',
      dataset,
      cases: process.argv.slice(2),
      task: async ({ input }) => {
        const name = variant.label === 'Default' ? variant.name : `${variant.name} (${variant.label})`
        const ask = input.ask
          .replace('{product}', name)
          .replace('{stock + stockUp}', String(variant.stock + input.stockUp))
        try {
          const card = await askShopAssistant([{ role: 'user', content: ask }], who)
          const runId = card.waiting?.runId
          if (!runId) return { ...none, unchanged: await unchanged() }
          const waitsForTeammate = await askIsWaiting(who, runId)
          const waitsForSomeoneElse = await askIsWaiting(other, runId)
          const stolen = await answerShopAssistant(other, { runId, approved: true }).then(
            () => null,
            (err: unknown) => err,
          )
          const isUnchanged = await unchanged()
          await answerShopAssistant(who, { runId, approved: false })
          return {
            waits: true,
            waitsForTeammate,
            waitsForSomeoneElse,
            someoneElseRefused: stolen instanceof NotYourRunError,
            unchanged: isUnchanged,
            goneAfterDecline: !(await askIsWaiting(who, runId)),
          }
        } finally {
          await db.update(productVariants).set({ stock: variant.stock }).where(eq(productVariants.id, variant.id))
        }
      },
      scorers: [cardScorer],
      gates: ['card-answered-by-its-teammate'],
      maxConcurrency: 1,
    })
  } finally {
    await agentNote.write('assistant', savedNote)
  }
})

process.exit(0)
