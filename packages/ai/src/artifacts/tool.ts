import { createTool } from '@mastra/core/tools'
import { and, artifactRuns, artifacts, desc, eq, getDb, gt, isNotNull } from '@omni/db'
import type { ArtifactChannel, ArtifactDefinition, Channel } from '@omni/shared'
import { artifactNeedsOrder } from '@omni/shared'
import { z } from 'zod'
import { ArtifactProblem, startArtifact } from './engine.ts'

/** The artifact name of a chat's channel; widget chats are the website. */
const artifactChannel = (channel: Channel | undefined): ArtifactChannel | null =>
  channel === 'widget' ? 'web' : (channel ?? null)

/** Channels that can draw an artifact's card so far; the others get it as steps later. */
const DRAWN: ArtifactChannel[] = ['web']

/** The shop's artifacts this chat can open: on, approved, and made for its channel. */
export async function openableArtifacts(channel: Channel | undefined) {
  const here = artifactChannel(channel)
  if (!here || !DRAWN.includes(here)) return []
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
    'Artifacts: tap-through cards that finish a job without typing, the shop’s own way. When the customer’s message fits one, open it with open-artifact instead of asking its questions in words. For one that works on an order, find their order first and pass its number.',
    ...list.map(
      (a) =>
        `- ${a.key}: opens for ${a.definition.opens_on}${a.definition.not_for ? `; not for ${a.definition.not_for}` : ''}${artifactNeedsOrder(a.definition) ? ' (needs the order number)' : ''}`,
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
    .filter((s) => s.done)
    .map((s) => `${s.text}: ${s.answer ?? (s.ok === false ? `no (${s.text})` : 'yes')}`)
    .join('; ')
  if (run.status === 'open') {
    const waiting = run.steps.find((s) => !s.done)
    return `The customer has the “${run.definition.title}” card open${waiting ? `, waiting at “${waiting.text}”` : ''}${answered ? ` (so far: ${answered})` : ''}. If they wrote instead of tapping, answer them in words; the card stays open for them.`
  }
  if (run.status === 'done') {
    const outcome = run.steps.at(-1)?.text ?? ''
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
    'number you found with check-orders or find-order. Your reply goes with the card: one short line ("You can sort ' +
    'it right here."), never its questions or steps.',
  inputSchema: z.object({
    artifact: z.string().describe('Its key from the list in your instructions'),
    orderNumber: z.number().int().positive().optional().describe('The order it is about, when it needs one'),
  }),
  outputSchema: z.object({ ok: z.boolean(), error: z.string().optional(), note: z.string().optional() }),
  execute: async ({ artifact, orderNumber }, context) => {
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
