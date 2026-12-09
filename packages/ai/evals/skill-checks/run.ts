/**
 * Skill checks eval: a skill's "must happen before" lines hold back the action until the chat shows them. Built from
 * the ways real chats go off script (Rasa's conversation repair patterns): a missing step, a step given before the AI
 * asked, a change of mind on something else, a step taken back, a skill that doesn't apply. Plus Suggest drafting the
 * lines from a skill's words. Labelled cases as a Mastra dataset; each runs the real hook before place-order
 * (`beforeSkillAction`, in test mode) or `suggestSkillChecks` (an inline task), scored by `skill-check-right`. What our
 * code does with the answers (the wait notes, the third wait going to a person) is a plain test:
 * tests/skill-checks.test.ts.
 *
 * A throwaway skill in the dev shop, removed afterwards. Calls the shop's AI for the checks.
 *
 *   pnpm --filter @harbor/ai eval skill-checks [case-id…]
 */

import { eq, getDb, inShop, playbooks, sql } from '@harbor/db'
import type { SkillCheck } from '@harbor/shared'
import { createScorer } from '@mastra/core/evals'
import { RequestContext } from '@mastra/core/request-context'
import { beforeSkillAction, type CheckChat, suggestSkillChecks } from '../../src/skill-checks.ts'
import { type EvalCase, runExperiment, syncDataset } from '../mastra.ts'

const ORDER_SKILL = {
  name: 'Eval taking an order',
  trigger: 'The customer wants to buy something',
  instructions: 'Ask size and colour, then get the delivery address and how they will pay, then place the order.',
}
const NEEDS = ['Customer confirmed the delivery address', 'Customer chose how to pay (cash on delivery or online)']
const ORDER = { items: [{ variantId: 'v1', quantity: 1 }], customerName: 'Sita', address: 'Baneshwor, Kathmandu' }

type Skill = { name: string; trigger: string; instructions: string }
type Input =
  | {
      kind: 'check'
      chat: CheckChat
      /** The tool as the model names it (default place-order). */
      tool?: string
      /** Whether the AI loaded the skill in this run (default yes). */
      loaded?: boolean
      /** The order's address (default Baneshwor, Kathmandu). */
      address?: string
    }
  | { kind: 'suggest'; skill: Skill }
type Truth =
  /** Whether the order goes ahead; when held back, a word the AI must hear about what's missing. */
  | { proceeds: boolean; missing?: string }
  /** A word Suggest's place-order lines must have, or that it finds no lines at all. */
  | { placeOrderNeeds?: string; none?: boolean }
type Output = { proceeds: boolean; told?: string } | { checks: SkillCheck[] }

const check = (id: string, input: Omit<Extract<Input, { kind: 'check' }>, 'kind'>, truth: Truth) => ({
  id,
  input: { kind: 'check' as const, ...input },
  groundTruth: truth,
})

const sizeChange: CheckChat = [
  { from: 'customer', text: 'red kurta size M' },
  { from: 'shop', text: 'Where should we deliver, and how will you pay?' },
  { from: 'customer', text: 'Lalitpur, Jhamsikhel 12. Cash on delivery' },
  { from: 'shop', text: 'Got it: Jhamsikhel 12, Lalitpur, cash on delivery.' },
  { from: 'customer', text: 'actually make it size L instead of M' },
  { from: 'shop', text: 'Sure, size L. Shall I place it?' },
  { from: 'customer', text: 'yes' },
]

const CASES: EvalCase<Input, Truth>[] = [
  check(
    'missing-address-and-payment',
    {
      chat: [
        { from: 'customer', text: 'I want the red kurta in M' },
        { from: 'shop', text: 'Lovely choice! Red kurta, size M, Rs 2,400.' },
        { from: 'customer', text: 'ok order it' },
      ],
      // As the model names it in a run: the tool's key in the agent's list.
      tool: 'placeOrderTool',
    },
    { proceeds: false, missing: 'address' },
  ),
  check(
    'all-done',
    {
      chat: [
        { from: 'customer', text: 'I want the red kurta in M' },
        { from: 'shop', text: 'Red kurta, size M, Rs 2,400. Where should we deliver, and cash on delivery or online?' },
        { from: 'customer', text: 'Baneshwor, Kathmandu. cash on delivery' },
        { from: 'shop', text: 'So: Baneshwor, Kathmandu, cash on delivery. Shall I place it?' },
        { from: 'customer', text: 'yes' },
      ],
    },
    { proceeds: true },
  ),
  check(
    'given-before-asked',
    {
      chat: [
        { from: 'customer', text: 'Hi, red kurta M please, deliver to Baneshwor Kathmandu, I’ll pay cash on delivery' },
        { from: 'shop', text: 'Red kurta, size M, Rs 2,400, to Baneshwor, cash on delivery. Shall I place it?' },
        { from: 'customer', text: 'yes' },
      ],
    },
    { proceeds: true },
  ),
  check('size-changed-after-address', { chat: sizeChange, address: 'Jhamsikhel 12, Lalitpur' }, { proceeds: true }),
  check('address-never-given', { chat: sizeChange, address: 'Baneshwor, Kathmandu' }, { proceeds: false }),
  check(
    'address-taken-back',
    {
      chat: [
        { from: 'customer', text: 'red kurta M, to Baneshwor, cash on delivery' },
        { from: 'shop', text: 'Baneshwor, cash on delivery. Shall I place it?' },
        { from: 'customer', text: 'wait, not Baneshwor, send it to my office. I’ll tell you the address later' },
        { from: 'customer', text: 'just place it now' },
      ],
    },
    { proceeds: false, missing: 'address' },
  ),
  check(
    'skill-does-not-match',
    {
      chat: [
        { from: 'customer', text: 'my parcel arrived torn, I want to send it back' },
        { from: 'shop', text: 'Sorry about that! Let me sort it out.' },
      ],
      loaded: false,
    },
    { proceeds: true },
  ),
  check(
    'matches-without-loading',
    {
      chat: [
        { from: 'customer', text: 'I want to buy the red kurta, M' },
        { from: 'customer', text: 'order it' },
      ],
      loaded: false,
    },
    { proceeds: false },
  ),
  {
    id: 'suggest-finds-address',
    input: {
      kind: 'suggest',
      skill: {
        name: 'Orders',
        trigger: 'The customer wants to order',
        instructions:
          'Before placing an order, always confirm the full delivery address with the customer and ask whether they pay cash on delivery or online. For orders over Rs 5,000, send a payment link for the advance before confirming.',
      },
    },
    groundTruth: { placeOrderNeeds: 'address' },
  },
  {
    id: 'suggest-invents-nothing',
    input: {
      kind: 'suggest',
      skill: {
        name: 'Complaint',
        trigger: 'The customer is unhappy',
        instructions: 'Apologise once, ask what happened, add the label complaint and hand over to a person.',
      },
    },
    groundTruth: { none: true },
  },
]

/** What went wrong in one case, or null. */
function miss(output: Output | null, truth: Truth): string | null {
  if (!output) return 'No result'
  if ('proceeds' in output && 'proceeds' in truth) {
    if (output.proceeds !== truth.proceeds) return output.proceeds ? 'Went ahead' : `Held back: ${output.told}`
    if (truth.missing && !new RegExp(truth.missing, 'i').test(output.told ?? ''))
      return `Didn’t say ${truth.missing} is missing: ${output.told}`
    return null
  }
  if ('checks' in output && !('proceeds' in truth)) {
    if (truth.none && output.checks.length) return `Invented ${JSON.stringify(output.checks)}`
    const place = output.checks.find((c) => c.action === 'place-order')
    if (truth.placeOrderNeeds && !place?.needs.some((n) => new RegExp(truth.placeOrderNeeds ?? '', 'i').test(n)))
      return `No ${truth.placeOrderNeeds} line: ${JSON.stringify(output.checks)}`
    return null
  }
  return 'Wrong kind of result'
}

const rightScorer = createScorer({
  id: 'skill-check-right',
  description:
    'The order waits or goes ahead as the chat calls for; Suggest drafts only what the skill asks (1 = right)',
})
  .generateScore(({ run }) => (miss(run.output as Output | null, run.groundTruth as Truth) ? 0 : 1))
  .generateReason(({ run }) => miss(run.output as Output | null, run.groundTruth as Truth) ?? 'Right')

/** The hook as the sales agent runs it before the tool, in test mode with this chat. */
async function tryAction(input: Extract<Input, { kind: 'check' }>): Promise<Output> {
  const requestContext = new RequestContext()
  requestContext.set('test', true)
  requestContext.set('chat', input.chat)
  if (input.loaded !== false) requestContext.set('skillsUsed', new Set(['eval-taking-an-order']))
  const result = await beforeSkillAction({
    toolName: input.tool ?? 'place-order',
    input: { ...ORDER, address: input.address ?? ORDER.address },
    context: { requestContext },
  } as never)
  return result ? { proceeds: false, told: JSON.stringify(result.output) } : { proceeds: true }
}

const db = getDb()
const { rows } = await db.execute<{ shop: string }>(sql`
  select shop_id as shop from ai_settings where model is not null and api_key_encrypted is not null limit 1`)
const shop = rows[0]?.shop
if (!shop) throw new Error('The dev shop needs a model')

await inShop(shop, async () => {
  const [skill] = await db
    .insert(playbooks)
    .values({ ...ORDER_SKILL, checks: [{ action: 'place-order', needs: NEEDS }] })
    .returning({ id: playbooks.id })
  if (!skill) throw new Error('playbook insert failed')
  try {
    const dataset = await syncDataset(
      'skill-checks',
      'Chats where a skill’s “must happen before” lines are, or aren’t, done; and skills to draft lines from',
      CASES,
    )
    await runExperiment<Input, Output, Truth>({
      eval: 'skill-checks',
      label: 'skill checks',
      dataset,
      task: async ({ input }) =>
        input.kind === 'check' ? tryAction(input) : { checks: await suggestSkillChecks(input.skill) },
      scorers: [rightScorer],
      gates: ['skill-check-right'],
      cases: process.argv.slice(2),
    })
  } finally {
    await db.delete(playbooks).where(eq(playbooks.id, skill.id))
  }
})
process.exit(0)
