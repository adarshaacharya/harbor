import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MessageSquareText, Search, Zap } from 'lucide-react'
import { useState } from 'react'
import { useSearch } from '@/context/search-provider'
import { AssistantSheet } from '@/features/assistant/assistant-sheet'
import { NotificationBell } from '@/features/notifications/bell'
import { ShopSwitcher } from '@/features/shops/shop-switcher'
import { aiSettingsQuery, inboxesQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { UserMenu } from './user-menu'

/** Shop switcher, search and whether the AI is answering, above every page. */
export function TopBar() {
  const { setOpen } = useSearch()
  const [asking, setAsking] = useState(false)
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const { data: ai } = useQuery(aiSettingsQuery)
  // The master switch in AI settings overrides the per-channel switches.
  const aiChannels = ai?.enabled === false ? 0 : inboxes.filter((i) => i.aiEnabled).length

  return (
    <header className="flex h-12 shrink-0 items-center gap-2.5 border-b px-4 md:gap-4 md:ps-6 md:pe-5">
      <span className="flex size-6.5 items-center justify-center rounded-md bg-primary text-primary-foreground md:hidden">
        <Zap className="size-3.25" fill="currentColor" />
      </span>
      <div className="min-w-0 md:hidden">
        <ShopSwitcher />
      </div>
      <div className="hidden flex-1 md:block">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-keyshortcuts="Meta+K Control+K"
          className="flex h-8 w-full max-w-80 items-center gap-2 rounded-md bg-muted px-2.5 text-faint-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Search className="size-3.5" />
          <span className="flex-1 text-start">Search chats, orders, products</span>
          <kbd className="rounded border bg-background px-1.25 font-sans text-[11px] leading-4">⌘K</kbd>
        </button>
      </div>
      {inboxes.length > 0 && (
        <Link
          to="/settings/channels"
          title={
            aiChannels
              ? `The AI replies on ${aiChannels} ${aiChannels === 1 ? 'channel' : 'channels'}`
              : 'The AI isn’t replying anywhere'
          }
          className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:inline-flex"
        >
          <span className={cn('size-1.5 rounded-full', aiChannels ? 'bg-success' : 'bg-faint-foreground')} />
          {aiChannels ? 'AI on' : 'AI off'}
        </Link>
      )}
      <button
        type="button"
        onClick={() => setAsking(true)}
        title="Ask anything about your shop"
        className="hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent md:flex"
      >
        <MessageSquareText className="size-3.5 text-muted-foreground" />
        Ask
      </button>
      <NotificationBell className="hidden md:flex" />
      <div className="ms-auto flex items-center gap-1 md:hidden">
        <button
          type="button"
          onClick={() => setAsking(true)}
          aria-label="Ask your shop"
          className="flex size-11 items-center justify-center text-muted-foreground"
        >
          <MessageSquareText className="size-4.5" />
        </button>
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
      <AssistantSheet open={asking} onOpenChange={setAsking} />
    </header>
  )
}
