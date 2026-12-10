import { useEffect, useEffectEvent } from 'react'

/** Open layers that take Esc for themselves. */
const LAYERS =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'

/**
 * Whether a dialog, sheet or menu was open when Esc went down, seen before it closes itself: window capture runs before
 * the layer's own listener.
 */
let layerOnTop = false
const onKeyCapture = (e: KeyboardEvent) => {
  if (e.key === 'Escape') layerOnTop = Boolean(document.querySelector(LAYERS))
}

/** Typing in a box, or a menu or confirm is open: list keys wait. */
const busy = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null
  if (e.metaKey || e.ctrlKey || e.altKey) return true
  // A side panel (dialog) is fine: j / k move to the next item while it's open. Menus and confirms aren't.
  if (
    el?.closest(
      'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="alertdialog"]',
    )
  )
    return true
  return false
}

/**
 * Linear-style keys for a list beside an open item: j / k (or ↓ / ↑) open the next or previous row, Esc closes it.
 * `ids` are the rows in the order shown. Rows scroll into view by `data-row-id`.
 */
export function useListKeys(ids: string[], current: string | undefined, open: (id: string | undefined) => void) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (busy(e) || ids.length === 0) return
    const at = current ? ids.indexOf(current) : -1
    let next: string | undefined
    if (e.key === 'j' || e.key === 'ArrowDown') next = ids[Math.min(at + 1, ids.length - 1)]
    else if (e.key === 'k' || e.key === 'ArrowUp') next = ids[Math.max(at - 1, 0)]
    else if (e.key === 'Escape' && current) {
      // Esc closes the panel or menu on top first (it closes itself), not the item under it too.
      if (!layerOnTop) open(undefined)
      return
    } else return
    e.preventDefault()
    if (!next || next === current) return
    open(next)
    document.querySelector(`[data-row-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' })
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyCapture, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKeyCapture, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
}
