import type { MetaChannel, MetaInboxConfig } from '@harbor/shared'
import { and, eq } from 'drizzle-orm'
import type { Db } from './index.ts'
import { inboxes } from './schema.ts'
import { decryptSecret } from './secrets.ts'

export type MetaCredentials = { accountId: string; accessToken: string; businessAccountId?: string }

/**
 * The access token for one of the current shop's WhatsApp numbers, Pages or Instagram accounts (the first
 * connected one when no account is named), as saved in Settings → Channels. Never from env, so one shop can never
 * send with another's token.
 */
export async function metaCredentials(db: Db, channel: MetaChannel, accountId?: string) {
  const rows = await db
    .select({ accountId: inboxes.externalAccountId, config: inboxes.config })
    .from(inboxes)
    .where(and(eq(inboxes.channel, channel), accountId ? eq(inboxes.externalAccountId, accountId) : undefined))
  const saved = rows.find((r) => (r.config as MetaInboxConfig).accessTokenEncrypted)
  if (saved) {
    const config = saved.config as MetaInboxConfig
    return {
      accountId: saved.accountId,
      accessToken: decryptSecret(config.accessTokenEncrypted as string),
      businessAccountId: config.businessAccountId,
    } satisfies MetaCredentials
  }
  return undefined
}
