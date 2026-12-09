import { log } from '@harbor/log'
import type { AiActivityData, AiActivityKind } from '@harbor/shared'
import type { Db } from './index.ts'
import { aiActivity } from './schema.ts'

/** Longest line kept for a summary or a quoted text. */
const MAX = 500

/**
 * One line in the AI's day. Never fails the work it describes: a missing log line is better than a lost reply.
 * Runs inside the shop (`inShop`).
 */
export async function logAiActivity(
  db: Db,
  row: { conversationId?: string | null; kind: AiActivityKind; summary: string; data?: AiActivityData },
) {
  const clip = (text?: string) => (text && text.length > MAX ? `${text.slice(0, MAX - 1)}…` : text)
  const data = row.data ?? {}
  await db
    .insert(aiActivity)
    .values({
      conversationId: row.conversationId ?? null,
      kind: row.kind,
      summary: clip(row.summary) ?? '',
      data: {
        ...data,
        original: clip(data.original),
        customerText: clip(data.customerText),
        sentText: clip(data.sentText),
      },
    })
    .catch((err) => log.error('[ai-activity]', err))
}
