import { useHotkey } from '@tanstack/react-hotkeys'
import { appHotkeys } from '@/lib/hotkeys'

/**
 * Linear-style keys for a list beside an open item: j / k (or ↓ / ↑) open the next or previous row, Esc closes it.
 * `ids` are the rows in the order shown. Rows scroll into view by `data-row-id`, or by `reveal` for a list that only
 * draws the rows in view.
 *
 * Typing in a box, an open dialog or confirm (their own scope), and a menu or side panel taking Esc for itself all
 * leave these keys alone; the hotkeys library handles each.
 */
export function useListKeys(
  ids: string[],
  current: string | undefined,
  open: (id: string | undefined) => void,
  reveal?: (index: number) => void,
) {
  const enabled = ids.length > 0
  const step = (by: 1 | -1) => {
    const at = current ? ids.indexOf(current) : -1
    const index = Math.min(Math.max(at + by, 0), ids.length - 1)
    const next = ids[index]
    if (!next || next === current) return
    open(next)
    if (reveal) reveal(index)
    else document.querySelector(`[data-row-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  useHotkey(appHotkeys['list.next'], () => step(1), { enabled })
  useHotkey(appHotkeys['list.previous'], () => step(-1), { enabled })
  useHotkey(appHotkeys['list.close'], () => open(undefined), { enabled: enabled && current !== undefined })
}
