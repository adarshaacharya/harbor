import type { Channel, EmailInboxConfig, InboxItem, MetaInboxConfig, MetaInboxPublic } from './index.ts'

/**
 * Whether a channel has what it needs to send, from its saved settings: a WhatsApp number, Page or Instagram account
 * its access token, a mailbox its password. Website chat sends through the widget, so it always can. The one rule the
 * sender, Settings › Channels, Templates and Broadcasts share, so no screen says "connected" while another says not.
 * Sample chats can sit in an inbox that has none of these: it shows as not connected.
 */
export function canSendFrom(channel: Channel, config: Record<string, unknown>): boolean {
  if (channel === 'widget') return true
  if (channel === 'email') return Boolean((config as EmailInboxConfig).passwordEncrypted)
  return Boolean((config as MetaInboxConfig).accessTokenEncrypted)
}

/**
 * The next step before the shop's WhatsApp can send templates and broadcasts: connect a number, add its Business
 * Account ID (templates live there), or nothing left to do.
 */
export function whatsAppStep(inboxes: InboxItem[]): 'connect' | 'business-account' | 'ready' {
  const connected = inboxes.filter((i) => i.channel === 'whatsapp' && i.connected)
  if (connected.length === 0) return 'connect'
  return connected.some((i) => (i.config as MetaInboxPublic).businessAccountId) ? 'ready' : 'business-account'
}
