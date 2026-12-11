import { createStore } from '@tanstack/react-store'

/** Text another part of the chat screen wrote for the composer (the customer panel's Remind), until it takes it. */
type Pending = { conversationId: string; text: string; at: number }

export const composerDraft = createStore({ pending: null as Pending | null }, ({ setState }) => ({
  put: (conversationId: string, text: string) =>
    setState(() => ({ pending: { conversationId, text, at: Date.now() } })),
}))
