import { randomUUID } from 'node:crypto'
import type { WidgetInboundPayload } from '@omni/shared'
import type { ChannelAdapter, InboundEvent } from './types.ts'

/**
 * Website chat widget. Messages arrive through our own public API (already authenticated with a
 * visitor token), and replies are delivered by the widget reading them back, so sending only
 * assigns an id.
 */
export function createWidgetAdapter(): ChannelAdapter {
  return {
    channel: 'widget',

    verifySignature: () => true,

    parseWebhook(payload) {
      const p = payload as Partial<WidgetInboundPayload>
      if (!p.inboxKey || !p.visitorId || !p.messageId || typeof p.text !== 'string') return []
      const event: InboundEvent = {
        kind: 'message',
        channel: 'widget',
        accountId: p.inboxKey,
        from: p.visitorId,
        externalId: p.messageId,
        timestamp: p.sentAt ? new Date(p.sentAt) : new Date(),
        type: 'text',
        text: p.text,
      }
      return [event]
    },

    async sendText() {
      return { externalId: `widget:${randomUUID()}` }
    },
  }
}
