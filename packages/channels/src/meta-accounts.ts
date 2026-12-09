import { env } from '@harbor/env'
import { createMetaMessagingAdapter } from './meta-messaging.ts'
import type { ChannelAdapter } from './types.ts'
import { createWhatsAppAdapter, createWhatsAppTemplates } from './whatsapp.ts'

type MetaChannel = 'whatsapp' | 'messenger' | 'instagram'
type Credentials = { accessToken: string; businessAccountId?: string }

const graphVersion = () => env.META_GRAPH_VERSION

/** A sending adapter for one shop's account, built from its own token. */
export function metaAdapter(channel: MetaChannel, credentials: Credentials): ChannelAdapter {
  const config = { accessToken: credentials.accessToken, graphVersion: graphVersion() }
  if (channel === 'whatsapp') return createWhatsAppAdapter(config)
  return createMetaMessagingAdapter(channel, { ...config, publicUrl: env.PUBLIC_URL })
}

export const whatsAppTemplatesFor = (credentials: Credentials | undefined) =>
  createWhatsAppTemplates({
    accessToken: credentials?.accessToken,
    businessAccountId: credentials?.businessAccountId,
    graphVersion: graphVersion(),
  })

const FIELDS: Record<MetaChannel, string> = {
  whatsapp: 'display_phone_number,verified_name',
  messenger: 'name',
  instagram: 'username,name',
}

/**
 * Asks Meta who the account is with the token given, so a wrong ID or token is caught when connecting.
 * Returns a display name for the inbox.
 */
export async function verifyMetaAccount(channel: MetaChannel, accountId: string, credentials: Credentials) {
  const res = await fetch(`https://graph.facebook.com/${graphVersion()}/${accountId}?fields=${FIELDS[channel]}`, {
    headers: { Authorization: `Bearer ${credentials.accessToken}` },
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => ({}))) as {
    error?: { message?: string }
    display_phone_number?: string
    verified_name?: string
    name?: string
    username?: string
  }
  if (!res.ok || body.error) {
    throw new Error(`Meta did not accept this ID and token: ${body.error?.message ?? res.statusText}`)
  }
  if (channel === 'whatsapp' && credentials.businessAccountId) {
    const waba = await fetch(
      `https://graph.facebook.com/${graphVersion()}/${credentials.businessAccountId}?fields=name`,
      { headers: { Authorization: `Bearer ${credentials.accessToken}` }, signal: AbortSignal.timeout(15_000) },
    )
    if (!waba.ok) throw new Error('Meta did not accept the WhatsApp Business Account ID with this token')
  }
  if (channel === 'whatsapp') {
    return [body.verified_name, body.display_phone_number].filter(Boolean).join(' · ') || accountId
  }
  return (channel === 'instagram' && body.username ? `@${body.username}` : body.name) || accountId
}
