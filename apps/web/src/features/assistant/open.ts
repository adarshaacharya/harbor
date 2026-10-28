const ASK = 'omni:ask'

/** Opens the shop assistant from anywhere, with a draft in the message box. */
export function openAssistant(draft = '') {
  window.dispatchEvent(new CustomEvent<string>(ASK, { detail: draft }))
}

/** Calls `handler` with the draft whenever something asks to open the assistant. Returns the unsubscribe. */
export function onOpenAssistant(handler: (draft: string) => void) {
  const listener = (e: Event) => handler((e as CustomEvent<string>).detail)
  window.addEventListener(ASK, listener)
  return () => window.removeEventListener(ASK, listener)
}
