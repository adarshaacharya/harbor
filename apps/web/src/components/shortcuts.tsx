import {
  type RegisteredAppHotkeyListItem,
  useAppHotkeyList,
  useFormatForDisplay,
  useHotkey,
} from '@tanstack/react-hotkeys'
import { useNavigate } from '@tanstack/react-router'
import { Fragment, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { appHotkeys } from '@/lib/hotkeys'

/** App-wide keys that belong to no one page: "g then …" to move between pages, and `?` for the list of shortcuts. */
export function Shortcuts() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  useHotkey(appHotkeys['go.home'], () => void navigate({ to: '/home' }))
  useHotkey(appHotkeys['go.inbox'], () => void navigate({ to: '/inbox' }))
  useHotkey(appHotkeys['go.orders'], () => void navigate({ to: '/orders', search: { status: 'pending' } }))
  useHotkey(appHotkeys['go.products'], () => void navigate({ to: '/products' }))
  useHotkey(appHotkeys['go.customers'], () => void navigate({ to: '/customers', search: { segment: 'all' } }))
  useHotkey(appHotkeys['go.settings'], () => void navigate({ to: '/settings' }))
  useHotkey(appHotkeys['shortcuts.open'], () => setOpen(true))

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <ShortcutList onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function ShortcutList({ onClose }: { onClose: () => void }) {
  // `?` again closes it: inside the dialog the opening shortcut is paused.
  useHotkey(appHotkeys['shortcuts.open'], onClose)
  const list = useAppHotkeyList().filter((item) => item.appHotkey.hotkey !== null)
  const groups = new Map<string, RegisteredAppHotkeyListItem[]>()
  for (const item of list) {
    const group = item.appHotkey.meta?.group ?? ''
    groups.set(group, [...(groups.get(group) ?? []), item])
  }

  return (
    <div className="flex flex-col gap-4">
      {[...groups].map(([group, items]) => (
        <section key={group} className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{group}</h3>
          {items.map((item) => (
            <Row key={item.appHotkey.id} item={item} />
          ))}
        </section>
      ))}
    </div>
  )
}

function Row({ item }: { item: RegisteredAppHotkeyListItem }) {
  const format = useFormatForDisplay()
  const { hotkey, meta } = item.appHotkey
  if (hotkey === null) return null
  // A sequence ("g then i") shows each key; alternates ("j or ↓") show each way.
  const label = format(hotkey, { sequenceSeparator: ' then ', alternatesSeparator: ' or ' })
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span>{meta?.name}</span>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {label.split(/( then | or )/).map((part, i) =>
          part === ' then ' || part === ' or ' ? (
            <Fragment key={i}>{part.trim()}</Fragment>
          ) : (
            <kbd
              key={i}
              dir="ltr"
              className="rounded border bg-muted px-1.25 font-sans text-[11px] leading-4 text-foreground"
            >
              {part}
            </kbd>
          ),
        )}
      </span>
    </div>
  )
}
