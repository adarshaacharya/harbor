import type { NotificationItem } from '@omni/shared'

const who = (n: NotificationItem) => (n.actor.type === 'ai' ? 'The AI' : (n.actor.name ?? 'A teammate'))
const name = (n: NotificationItem) => n.conversation?.contactName
/** "Ram Thapa's chat", or "a chat" for visitors who never gave a name. */
const chat = (n: NotificationItem) => (name(n) ? `${name(n)}’s chat` : 'a chat')

/** Headline and detail for a bell item, shared by the bell and desktop pop-ups. */
export function describeNotification(n: NotificationItem): { title: string; body: string } {
  switch (n.kind) {
    case 'mention':
      return { title: `${who(n)} mentioned you in ${chat(n)}`, body: n.body }
    case 'assigned':
      return { title: `${who(n)} assigned you ${chat(n)}`, body: 'It shows under Mine in the inbox.' }
    case 'handover':
      return { title: `The AI handed over ${chat(n)}`, body: n.body }
    case 'order':
      return {
        title: `New order${n.order ? ` #${n.order.number}` : ''} from ${name(n) ?? 'a customer'}`,
        body: `${n.body} · awaiting approval`,
      }
  }
}

/** Where clicking a bell item goes. */
export function notificationTarget(n: NotificationItem) {
  if (n.kind === 'order' && n.order)
    return { to: '/orders', search: { status: 'pending', order: n.order.number } } as const
  if (n.conversation) return { to: '/inbox/$conversationId', params: { conversationId: n.conversation.id } } as const
  return { to: '/inbox' } as const
}
