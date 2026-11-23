import { create } from 'zustand'

/** Text another part of the chat screen wrote for the composer (the customer panel's Remind), until it takes it. */
type Pending = { conversationId: string; text: string; at: number }

export const useComposerDraft = create<{
  pending: Pending | null
  put: (conversationId: string, text: string) => void
}>((set) => ({
  pending: null,
  put: (conversationId, text) => set({ pending: { conversationId, text, at: Date.now() } }),
}))
