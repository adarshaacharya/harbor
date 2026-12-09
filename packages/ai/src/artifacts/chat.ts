import { and, artifactRuns, desc, eq, getDb } from '@harbor/db'
import type { ArtifactCard, ArtifactCompare } from '@harbor/shared'
import { ArtifactProblem, answerArtifact } from './engine.ts'

/**
 * Artifacts on channels that can't draw a card (WhatsApp, Instagram, Messenger, email): each step the customer
 * answers goes out as its own message, with its choices as buttons, a list or quick replies where the channel has
 * them, else written out to reply with. A tap comes back with the choice's id; a typed reply is matched to a choice.
 */

/** A choice's reply id: which run, which choice. */
const REPLY = 'art:'
export const artifactReplyId = (runId: string, choiceId: string) => `${REPLY}${runId}:${choiceId}`

/** The run and choice a tap is for, or null when it isn't an artifact's. */
function parseReply(replyId: string | undefined) {
  if (!replyId?.startsWith(REPLY)) return null
  const [runId, choiceId] = replyId.slice(REPLY.length).split(':')
  return runId && choiceId ? { runId, choiceId } : null
}

/**
 * The message for where a run stands: the AI's own line (when it opened the card), what was worked out since the
 * customer's last answer (checks, what was booked), then the step waiting for them, or the done line. `choices` are
 * the waiting step's, with reply ids.
 */
export function artifactStepMessage(card: ArtifactCard, intro = '') {
  const lastAnswer = card.steps.findLastIndex(
    (s) => s.done && (s.kind === 'ask' || s.kind === 'input' || s.kind === 'compare'),
  )
  const since = card.steps.slice(lastAnswer + 1).filter((s) => s.done && s.text)
  const waiting = card.steps.find((s) => !s.done)
  const lines = [
    intro,
    lastAnswer < 0 && card.orderNumber
      ? `*${card.title}* · #${card.orderNumber}`
      : lastAnswer < 0
        ? `*${card.title}*`
        : '',
    ...since.map((s) => `${s.text}${s.kind !== 'show' && s.ok !== false ? ' ✓' : ''}${s.link ? `\n${s.link}` : ''}`),
    waiting?.compare ? compareAsText(waiting.compare) : (waiting?.text ?? ''),
    card.status === 'done' && card.done ? `${card.done} ✓` : '',
  ].filter(Boolean)
  const choices =
    (waiting?.kind === 'ask' || waiting?.kind === 'compare') && waiting.choices?.length
      ? waiting.choices.map((c) => ({ id: artifactReplyId(card.runId, c.id), label: c.label }))
      : null
  return { text: lines.join('\n'), choices, waiting }
}

/** Products side by side, written out for a chat: a short block each, its rows on one line. */
const compareAsText = (compare: ArtifactCompare) =>
  compare.products
    .map(
      (p) =>
        `*${p.name}*\n${compare.rows
          .map((row, i) => [row, p.cells[i]] as const)
          .filter(([, cell]) => cell && cell !== '–')
          .map(([row, cell]) => `${row}: ${cell}`)
          .join(' · ')}`,
    )
    .join('\n\n')

/** The choices written out, for channels with no buttons (email): the customer replies with one. */
export const choicesAsText = (choices: { label: string }[]) =>
  `Reply with one: ${choices.map((c) => c.label).join(' · ')}`

/**
 * A customer's message as the answer to a card open in their chat: a tap on one of its choices, or a typed reply
 * that names a choice (or fills a box it asked for). Null when it isn't one, so the AI answers it as usual.
 */
export async function answerFromChat(input: { conversationId: string; replyId?: string; text: string }) {
  const db = getDb()
  const tapped = parseReply(input.replyId)
  const [run] = tapped
    ? await db
        .select()
        .from(artifactRuns)
        .where(and(eq(artifactRuns.id, tapped.runId), eq(artifactRuns.conversationId, input.conversationId)))
    : await db
        .select()
        .from(artifactRuns)
        .where(
          and(
            eq(artifactRuns.conversationId, input.conversationId),
            eq(artifactRuns.status, 'open'),
            eq(artifactRuns.test, false),
          ),
        )
        .orderBy(desc(artifactRuns.startedAt))
        .limit(1)
  if (run?.status !== 'open') return null
  const waiting = run.steps.find((s) => !s.done)
  if (!waiting) return null
  const typed = input.text.trim()
  const answer = tapped
    ? tapped.choiceId
    : waiting.kind === 'ask' || waiting.kind === 'compare'
      ? waiting.choices?.find((c) => c.label.toLowerCase() === typed.toLowerCase())?.id
      : waiting.kind === 'input' && typed
        ? typed
        : undefined
  if (!answer) return null
  try {
    return await answerArtifact(run.id, answer)
  } catch (err) {
    // Not a fit for the step (a stale tap, a box that wanted a number): the AI answers instead.
    if (err instanceof ArtifactProblem) return null
    throw err
  }
}
