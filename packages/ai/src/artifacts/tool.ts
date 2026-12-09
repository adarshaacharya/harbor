import { and, artifactRuns, artifacts, desc, eq, getDb, gt, isNotNull } from '@harbor/db'
import type { ArtifactChannel, ArtifactDefinition, Channel } from '@harbor/shared'
import { artifactNeedsOrder, artifactNeedsProducts, MAX_COMPARE_PRODUCTS } from '@harbor/shared'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { ArtifactProblem, startArtifact } from './engine.ts'

/** The artifact name of a chat's channel; widget chats are the website. */
const artifactChannel = (channel: Channel | undefined): ArtifactChannel | null =>
  channel === 'widget' ? 'web' : (channel ?? null)

/**
 * The shop's artifacts this chat can open: on, approved, and made for its channel. The website draws the card; the
 * other channels get its steps as messages with buttons, a list or quick replies (chat.ts).
 */
export async function openableArtifacts(channel: Channel | undefined) {
  const here = artifactChannel(channel)
  if (!here) return []
  const rows = await getDb()
    .select({ id: artifacts.id, key: artifacts.key, definition: artifacts.definition })
    .from(artifacts)
    .where(and(eq(artifacts.enabled, true), isNotNull(artifacts.definition)))
  return rows.flatMap((r) =>
    r.definition?.channels.includes(here)
      ? [{ id: r.id, key: r.key, definition: r.definition as ArtifactDefinition }]
      : [],
  )
}

/** What the AI is told about the artifacts it can open in this chat, or nothing when there are none. */
export async function artifactsPrompt(channel: Channel | undefined) {
  const list = await openableArtifacts(channel)
  if (!list.length) return ''
  return [
    'Artifacts: tap-through cards that finish a job without typing, the shop’s own way. When the customer’s message fits one, open it with open-artifact instead of asking its questions in words. For one that works on an order, find their order first and pass its number. For one that compares products, find them with search-products first and pass their productIds.',
    ...list.map(
      (a) =>
        `- ${a.key}: opens for ${a.definition.opens_on}${a.definition.not_for ? `; not for ${a.definition.not_for}` : ''}${artifactNeedsOrder(a.definition) ? ' (needs the order number)' : ''}${artifactNeedsProducts(a.definition) ? ` (needs 2 or ${MAX_COMPARE_PRODUCTS} productIds, each with a short line on what it’s good for)` : ''}`,
    ),
  ].join('\n')
}

/**
 * What the AI should know about artifacts in this chat lately: one open and waiting (the customer typed instead of
 * tapping), or one just finished and how it ended.
 */
export async function artifactNote(conversationId: string) {
  const [run] = await getDb()
    .select()
    .from(artifactRuns)
    .where(
      and(
        eq(artifactRuns.conversationId, conversationId),
        eq(artifactRuns.test, false),
        gt(artifactRuns.startedAt, new Date(Date.now() - 86_400_000)),
      ),
    )
    .orderBy(desc(artifactRuns.startedAt))
    .limit(1)
  if (!run) return ''
  const answered = run.steps
    .filter((s) => s.done && s.text)
    .map((s) => `${s.text}: ${s.answer ?? (s.ok === false ? `no (${s.text})` : 'yes')}`)
    .join('; ')
  // The catalogue ids of what they picked, so the AI can order it without searching again.
  const ids = run.definition.steps
    .flatMap((s) =>
      'compare' in s && run.answers[s.id]
        ? [`productId ${run.answers[s.id]}`]
        : 'choices' in s && s.choices === 'picked_variants' && run.answers[s.id]
          ? [`variantId ${run.answers[s.id]}`]
          : [],
    )
    .join(', ')
  const next = run.definition.steps.find((s) => 'do' in s && s.do === 'continue_chat' && run.answers[s.id])
  if (run.status === 'open') {
    const waiting = run.steps.find((s) => !s.done)
    return `The customer has the “${run.definition.title}” card open${waiting ? `, waiting at “${waiting.text}”` : ''}${answered ? ` (so far: ${answered})` : ''}. If they wrote instead of tapping, answer them in words; the card stays open for them.`
  }
  if (run.status === 'done') {
    const outcome = run.steps.at(-1)?.text ?? ''
    if (next && 'do' in next)
      return `The customer finished the “${run.definition.title}” card: ${answered}${ids ? ` (${ids})` : ''}. Carry on from there in the chat${next.note ? `: ${next.note}` : ''}. Don’t ask its questions again.`
    return `The customer finished the “${run.definition.title}” card: ${answered}. Outcome: ${outcome}. Don’t ask its questions again.`
  }
  return ''
}

/**
 * Opens an artifact in the chat: its card goes out with the reply, and the customer taps through it with no AI
 * between taps. Only artifacts that are on, approved and made for this chat's channel. Any card already open in the
 * chat is closed first, so one is open at a time.
 */
export const openArtifactTool = createTool({
  id: 'open-artifact',
  description:
    'Open one of the shop’s artifacts (listed in your instructions) in this chat: a card the customer taps through ' +
    'to finish a job, like a return or exchange, the shop’s own way. When it works on an order, pass the order ' +
    'number you found with check-orders or find-order; when it compares products, pass the productIds you found ' +
    'with search-products. Your reply goes with the card: one short line ("You can sort it right here."), never ' +
    'its questions, steps, prices or details.',
  inputSchema: z.object({
    artifact: z.string().describe('Its key from the list in your instructions'),
    orderNumber: z.number().int().positive().optional().describe('The order it is about, when it needs one'),
    productIds: z
      .array(z.uuid())
      .min(2)
      .max(MAX_COMPARE_PRODUCTS)
      .optional()
      .describe('The products to compare, from search-products, when it compares them'),
    goodFor: z
      .array(z.string().max(60))
      .max(MAX_COMPARE_PRODUCTS)
      .optional()
      .describe(
        'One short line per product, in the same order: what it’s good for, from its description, e.g. "Weddings, evenings"',
      ),
  }),
  outputSchema: z.object({ ok: z.boolean(), error: z.string().optional(), note: z.string().optional() }),
  execute: async ({ artifact, orderNumber, productIds, goodFor = [] }, context) => {
    const rc = context.requestContext
    const conversationId = rc?.get('conversationId')
    const contactId = rc?.get('contactId')
    if (typeof conversationId !== 'string' || typeof contactId !== 'string')
      return { ok: false, error: 'No chat to open it in' }
    const open = await openableArtifacts(rc?.get('channel') as Channel | undefined)
    const found = open.find((a) => a.key === artifact)
    if (!found) return { ok: false, error: 'That artifact can’t open in this chat. Help them in words.' }
    if (artifactNeedsOrder(found.definition) && !orderNumber)
      return { ok: false, error: 'It needs their order number: find the order first.' }
    if (artifactNeedsProducts(found.definition) && (productIds?.length ?? 0) < 2)
      return { ok: false, error: 'It needs the products to compare: find them with search-products first.' }
    const db = getDb()
    const test = rc?.get('test') === true
    // One card at a time: an older one still open is closed (never by a test run, which leaves real ones alone).
    if (!test)
      await db
        .update(artifactRuns)
        .set({ status: 'left', endedAt: new Date() })
        .where(
          and(
            eq(artifactRuns.conversationId, conversationId),
            eq(artifactRuns.status, 'open'),
            eq(artifactRuns.test, false),
          ),
        )
    try {
      const card = await startArtifact({
        artifactId: found.id,
        conversationId,
        contactId,
        orderNumber,
        products: productIds?.map((id, i) => ({ id, why: goodFor[i] })),
        test,
      })
      rc?.set('artifactRun', card.runId)
      return { ok: true, note: 'The card goes out with your reply. Keep your text to one short line.' }
    } catch (err) {
      if (err instanceof ArtifactProblem) return { ok: false, error: `${err.message}. Help them in words.` }
      throw err
    }
  },
})
