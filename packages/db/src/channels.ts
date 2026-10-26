import type { MetaChannel, MetaInboxConfig } from '@omni/shared'
import { and, eq } from 'drizzle-orm'
import { decryptSecret } from './ai.ts'
import { organizations } from './auth-schema.ts'
import type { Db } from './index.ts'
import { inboxes } from './schema.ts'

export type MetaCredentials = { accountId: string; accessToken: string; businessAccountId?: string }

const ENV_TOKEN: Record<MetaChannel, string> = {
  whatsapp: 'WHATSAPP_ACCESS_TOKEN',
  messenger: 'MESSENGER_PAGE_ACCESS_TOKEN',
  instagram: 'INSTAGRAM_ACCESS_TOKEN',
}

/**
 * The access token for one of the current shop's WhatsApp numbers, Pages or Instagram accounts (the first
 * connected one when no account is named). Tokens saved in Settings → Channels win; the .env tokens only
 * serve a single-shop install, so one shop can never send with another's token.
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
  if (rows.length > 0 && rows.every((r) => (r.config as MetaInboxConfig).disconnectedAt)) return undefined
  const envToken = process.env[ENV_TOKEN[channel]]
  if (!envToken || (await db.$count(organizations)) > 1) return undefined
  const fallbackAccount = accountId ?? rows[0]?.accountId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? ''
  return {
    accountId: fallbackAccount,
    accessToken: envToken,
    businessAccountId: channel === 'whatsapp' ? process.env.WHATSAPP_BUSINESS_ACCOUNT_ID : undefined,
  } satisfies MetaCredentials
}
