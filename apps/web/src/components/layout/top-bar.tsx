import { useAppHotkeys, useFormatForAria, useFormatForDisplay } from '@tanstack/react-hotkeys'
import { MessageSquareText, Search } from 'lucide-react'
import { Logo } from '@/assets/logo'
import { useSearch } from '@/context/search-provider'
import { AiSwitch } from '@/features/ai-switch'
import { AssistantSheet } from '@/features/assistant/assistant-sheet'
import { useAskPanel } from '@/features/assistant/use-ask-panel'
import { NotificationBell } from '@/features/notifications/bell'
import { ShopSwitcher } from '@/features/shops/shop-switcher'
import { UserMenu } from './user-menu'

/** Shop switcher, search and whether the AI is answering, above every page. */
export function TopBar() {
  const { setOpen } = useSearch()
  const searchKeys = useAppHotkeys()['search.open'].hotkey
  const formatKeys = useFormatForDisplay()
  const formatAria = useFormatForAria()
  const ask = useAskPanel()

  return (
    <header className="flex h-12 shrink-0 items-center gap-2.5 border-b px-4 md:gap-4 md:ps-6 md:pe-5">
      <Logo className="size-6.5 shrink-0 rounded-md md:hidden [&_svg]:size-3.75" />
      <div className="min-w-0 flex-1 md:hidden">
        <ShopSwitcher />
      </div>
      <div className="hidden flex-1 md:block">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-keyshortcuts={searchKeys ? formatAria(searchKeys) : undefined}
          className="flex h-8 w-full max-w-80 items-center gap-2 rounded-md bg-muted px-2.5 text-faint-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Search className="size-3.5" />
          <span className="flex-1 truncate text-start">Search orders, products, customers</span>
          {searchKeys && (
            <kbd dir="ltr" className="rounded border bg-background px-1.25 font-sans text-[11px] leading-4">
              {formatKeys(searchKeys)}
            </kbd>
          )}
        </button>
      </div>
      <AiSwitch className="hidden md:inline-flex" />
      <button
        type="button"
        onClick={() => ask.open()}
        title="Ask anything about your shop"
        className="hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent md:flex"
      >
        <MessageSquareText className="size-3.5 text-muted-foreground" />
        Ask
      </button>
      <NotificationBell className="hidden md:flex" />
      {/* Phones ask the shop from the Assistant tab. */}
      <div className="ms-auto flex shrink-0 items-center gap-1 md:hidden">
        <AiSwitch className="inline-flex" />
        <NotificationBell className="size-11" />
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Search"
          className="flex size-11 items-center justify-center text-muted-foreground"
        >
          <Search className="size-4.5" />
        </button>
        <UserMenu side="bottom" />
      </div>
      <AssistantSheet />
    </header>
  )
}
