import { useRouter, useRouterState } from '@tanstack/react-router'

/**
 * The assistant panel's state, kept in the URL so a reload, a shared link or Back lands on the same chat:
 * `ask` is the open chat, `askAgent` the agent a new chat talks to, `askView=full` the big view.
 */
export type AskSearch = { ask?: string; askAgent?: string; askView?: 'full' }

// The chat to reopen when the panel opens again in this tab (in memory only; the URL covers reloads).
let lastChat: string | undefined

export function useAskPanel() {
  const router = useRouter()
  const search = useRouterState({ select: (s) => s.location.search as AskSearch })
  const navigate = (next: AskSearch, replace = false) =>
    void router.navigate({
      to: '.',
      search: ((prev: Record<string, unknown>) => ({ ...prev, ...next })) as never,
      replace,
    })
  const chatId = search.ask || undefined

  return {
    chatId,
    agent: search.askAgent ?? 'assistant',
    full: search.askView === 'full',
    /** Opens the panel on the chat it last showed, or a new one (with `agent`, a new chat with that agent). */
    open: (agent?: string) => {
      const id = agent ? undefined : lastChat
      navigate({ ask: id ?? crypto.randomUUID(), askAgent: id || !agent || agent === 'assistant' ? undefined : agent })
    },
    /** Switches the open panel to a saved chat, or to a new one. */
    show: (id: string, agent?: string) => {
      lastChat = id
      navigate({ ask: id, askAgent: agent && agent !== 'assistant' ? agent : undefined }, true)
    },
    close: () => {
      lastChat = chatId
      navigate({ ask: undefined, askAgent: undefined, askView: undefined })
    },
    setFull: (full: boolean) => navigate({ askView: full ? 'full' : undefined }, true),
  }
}
