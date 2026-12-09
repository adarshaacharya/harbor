const ASK = 'harbor:ask'

/** Opens the operations agent from anywhere, with a draft in the message box. */
export function openAssistant(draft = '', agent?: string) {
  window.dispatchEvent(new CustomEvent<{ draft: string; agent?: string }>(ASK, { detail: { draft, agent } }))
}

/** Calls `handler` with the draft (and the agent to talk to, if one was picked) whenever something asks to open the assistant. Returns the unsubscribe. */
export function onOpenAssistant(handler: (draft: string, agent?: string) => void) {
  const listener = (e: Event) => {
    const { draft, agent } = (e as CustomEvent<{ draft: string; agent?: string }>).detail
    handler(draft, agent)
  }
  window.addEventListener(ASK, listener)
  return () => window.removeEventListener(ASK, listener)
}
