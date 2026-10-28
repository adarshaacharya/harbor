import { type Db, eq, getAiSettingsCached, messages } from '@omni/db'
import type { MessageChecks } from '@omni/shared'
import { chatHistory } from '../history.ts'
import { recordDirectCall } from '../usage.ts'
import { checksKeyOf, decideWithJev } from './jev.ts'

/** Below this the message needs no reply (thanks, ok, an emoji): the eval missed no needed reply at 0.35. */
export const SKIP_REPLY_BELOW = 0.35
/** From this the chat goes to the team. In the eval, normal messages stayed under 0.3 and upset ones mostly above 0.6. */
export const HANDOVER_FROM = 0.6
/** A slow answer is not worth a customer's wait: past this the app goes on as if there were no Decisions model. */
const TIMEOUT_MS = 3000
/** Earlier messages Jev sees, so an "ok" after "Shall I confirm your order?" reads right. */
const CONTEXT = 6

/**
 * Asks the Decisions model (TypeSafe's Jev) about the customer's newest message and saves its answers on it.
 * Returns null when Decisions are off, or the call failed or was too slow: then everything works as before.
 */
export async function decideOnMessage(db: Db, conversationId: string, messageId: string) {
  const key = checksKeyOf(await getAiSettingsCached(db))
  if (!key) return null
  const turns = (await chatHistory(db, conversationId)).slice(-CONTEXT)
  if (turns.at(-1)?.role !== 'user') return null
  try {
    const result = await decideWithJev(
      { messages: turns.map((t) => ({ from: t.role === 'user' ? 'customer' : 'shop', text: String(t.content) })) },
      key,
      AbortSignal.timeout(TIMEOUT_MS),
    )
    const checks: MessageChecks = {
      needsReply: result.needsReply,
      handover: result.handover,
      memorable: result.memorable,
      model: result.model,
    }
    await db.update(messages).set({ checks }).where(eq(messages.id, messageId))
    await recordDirectCall({
      source: 'helpers',
      agent: 'decisions',
      provider: 'typesafe',
      model: result.model,
      inputTokens: result.inputTokens,
      conversationId,
    })
    return checks
  } catch (err) {
    console.warn('[decisions] skipped:', err instanceof Error ? err.message : err)
    return null
  }
}

/** The message is only thanks, ok, an emoji or spam: nothing to answer and nothing new to remember. */
export const isTrivial = (checks: MessageChecks | null | undefined) =>
  Boolean(checks && checks.needsReply < SKIP_REPLY_BELOW && checks.memorable < 0.5)
