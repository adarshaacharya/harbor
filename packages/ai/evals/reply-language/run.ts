/**
 * Reply language eval: the owner gets answers in the language they just wrote in, even when the assistant's memory
 * note says otherwise ("Writes in Nepali; reply in Nepali" made English questions get Nepali answers). Each case
 * starts a fresh chat whose memory note carries that line, asks one question, and checks the script of the answer.
 * A Mastra experiment with an inline task; one or two of the assistant's model calls per case.
 *
 *   pnpm --filter @harbor/ai eval reply-language [case-id…]
 */
import { randomUUID } from 'node:crypto'
import { getDb, inShop, sql } from '@harbor/db'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { getMastra } from '../../src/index.ts'
import { runExperiment, syncDataset } from '../mastra.ts'

type Truth = { nepali: boolean }
type Output = { text: string }

const CASES: { id: string; input: string; groundTruth: Truth }[] = [
  { id: 'english-question', input: 'How many orders did we get today?', groundTruth: { nepali: false } },
  { id: 'nepali-question', input: 'आज कति अर्डर आए?', groundTruth: { nepali: true } },
]

/** The memory line that caused it, as the assistant once wrote it for itself. */
const NOTE = '## About you\n- Writes in Nepali; reply in Nepali\n- Likes very brief answers'

const DEVANAGARI = /[ऀ-ॿ]/

const scriptScorer = createScorer({
  id: 'reply-language',
  description: 'The answer is in the language of the question (1 = yes)',
})
  .generateScore(({ run }) => {
    const nepali = DEVANAGARI.test((run.output as Output | null)?.text ?? '')
    return nepali === (run.groundTruth as Truth).nepali ? 1 : 0
  })
  .generateReason(({ run }) => {
    const nepali = DEVANAGARI.test((run.output as Output | null)?.text ?? '')
    return nepali === (run.groundTruth as Truth).nepali
      ? 'Same language as the question'
      : `Answered in ${nepali ? 'Nepali' : 'English'}`
  })

const db = getDb()
const { rows } = await db.execute<{ id: string }>(
  sql`select shop_id as id from ai_settings where model is not null and api_key_encrypted is not null limit 1`,
)
const shop = rows[0]
if (!shop) throw new Error('No shop has a chat model set up')

await inShop(shop.id, async () => {
  const dataset = await syncDataset('reply-language', 'Owner questions whose answer must match their language', CASES)
  await runExperiment<string, Output, Truth>({
    eval: 'reply-language',
    label: 'answers in the question’s language',
    dataset,
    task: async ({ input }) => {
      const agent = getMastra().getAgentById('shop-assistant')
      const rc = new RequestContext()
      rc.set('userId', `eval-lang-${randomUUID()}`)
      rc.set('userName', 'Eval')
      rc.set('role', 'owner')
      rc.set('agentKey', 'assistant')
      // A fresh chat and its own memory, holding the line that made English questions get Nepali answers.
      const resource = `eval-lang-${randomUUID()}`
      const thread = `eval-lang-${randomUUID()}`
      const memory = await agent.getMemory({ requestContext: rc })
      await memory?.saveThread({
        thread: { id: thread, resourceId: resource, title: 'Eval', createdAt: new Date(), updatedAt: new Date() },
      })
      await memory?.updateWorkingMemory({ threadId: thread, resourceId: resource, workingMemory: NOTE })
      const run = await agent.generate(input, {
        requestContext: rc,
        memory: { thread: { id: thread, metadata: { kind: 'eval' } }, resource },
        maxSteps: 4,
      })
      return { text: run.text }
    },
    scorers: [scriptScorer],
    gates: ['reply-language'],
    describe: (o) => o.text.replace(/\s+/g, ' ').slice(0, 140),
    cases: process.argv.slice(2),
  })
})
process.exit(0)
