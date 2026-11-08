import { createContext, useContext, useEffect, useRef } from 'react'

/** The part of the page being edited, as the page's one Save / Discard footer drives it. */
export type FooterForm = { dirty: boolean; busy: boolean; save: () => void; discard: () => void }

export const FooterContext = createContext<((form: FooterForm | null) => void) | null>(null)

/**
 * Hands this form to the page's footer instead of showing its own buttons. Returns whether a footer is there, so a
 * form used elsewhere (setup, a dialog) keeps its own.
 */
export function useFooterForm(form: FooterForm) {
  const set = useContext(FooterContext)
  const latest = useRef(form)
  latest.current = form
  const { dirty, busy } = form
  useEffect(() => {
    set?.({ dirty, busy, save: () => latest.current.save(), discard: () => latest.current.discard() })
  }, [set, dirty, busy])
  useEffect(() => () => set?.(null), [set])
  return Boolean(set)
}
