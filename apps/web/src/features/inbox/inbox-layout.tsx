import type { ConversationListItem } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useParams } from '@tanstack/react-router'
import { Bot, Inbox, MessagesSquare, SearchIcon, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { useRealtimeStatus } from '@/context/realtime-provider'
import { conversationsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContactAvatar, contactLabel, shortTime } from './channel'

export { contactLabel } from './channel'

type Filter = 'all' | 'human' | 'ai'

/** "Needs you" = the AI is off for this chat, so a person has to reply. */
const needsHuman = (c: ConversationListItem) => !c.aiEnabled

const filters: { value: Filter; label: string; match: (c: ConversationListItem) => boolean }[] = [
  { value: 'all', label: 'All', match: () => true },
  { value: 'human', label: 'Needs you', match: needsHuman },
  { value: 'ai', label: 'AI', match: (c) => c.aiEnabled },
]

const senderPrefix = { user: 'You: ', ai: 'AI: ', system: '', contact: '' } as const

export function InboxLayout() {
  const { data: conversations = [], isPending, error } = useQuery(conversationsQuery)
  const { connected } = useRealtimeStatus()
  const { conversationId } = useParams({ strict: false })
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const query = search.trim().toLowerCase()
  const active = filters.find((f) => f.value === filter) ?? filters[0]
  const filtered = conversations.filter(
    (c) =>
      active.match(c) &&
      (!query || contactLabel(c.contact).toLowerCase().includes(query) || c.lastMessage?.toLowerCase().includes(query)),
  )

  return (
    <div className="flex min-h-0 flex-1">
      {/* Conversation list. On phones it hides while a conversation is open. */}
      <section
        aria-label="Conversations"
        className={cn('flex w-full shrink-0 flex-col border-e md:w-80 lg:w-[22rem]', conversationId && 'max-md:hidden')}
      >
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <SidebarTrigger className="-ms-1 md:hidden" />
          <h1 className="text-sm font-semibold">Inbox</h1>
          <span
            className="flex items-center gap-1.5 text-xs text-muted-foreground"
            title={connected ? 'Live updates are on' : 'Reconnecting to live updates'}
          >
            <span className={cn('size-1.5 rounded-full', connected ? 'bg-success' : 'animate-pulse bg-warning')} />
            {connected ? 'Live' : 'Reconnecting'}
          </span>
        </header>

        <div className="flex shrink-0 flex-col gap-2 border-b p-2">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint-foreground" />
            <input
              type="search"
              aria-label="Search conversations"
              placeholder="Search name or message"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full rounded-md bg-muted ps-8 pe-2 text-[13px] outline-none placeholder:text-faint-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div role="tablist" aria-label="Filter conversations" className="flex gap-1">
            {filters.map((f) => {
              const count = conversations.filter(f.match).length
              const selected = f.value === filter
              return (
                <button
                  key={f.value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFilter(f.value)}
                  className={cn(
                    'flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
                    selected && 'bg-accent font-medium text-accent-foreground',
                  )}
                >
                  {f.label}
                  <span
                    className={cn(
                      'tabular-nums text-faint-foreground',
                      f.value === 'human' && count > 0 && 'text-warning',
                    )}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {isPending && (
            <div className="flex flex-col gap-1 p-2">
              {Array.from({ length: 6 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
                <Skeleton key={i} className="h-15 w-full" />
              ))}
            </div>
          )}

          {error && <p className="p-4 text-[13px] text-destructive">Could not load conversations.</p>}

          {!isPending && !error && filtered.length === 0 && (
            <Empty className="py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox />
                </EmptyMedia>
                <EmptyTitle>
                  {query ? 'No matches' : filter === 'human' ? 'Nothing needs you' : 'No conversations'}
                </EmptyTitle>
                <EmptyDescription>
                  {query
                    ? 'Try another name or word.'
                    : filter === 'human'
                      ? 'The AI is handling every chat right now.'
                      : 'Messages from your channels appear here.'}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}

          <ul className="flex flex-col p-1.5">
            {filtered.map((c) => (
              <li key={c.id}>
                <ConversationRow conversation={c} active={c.id === conversationId} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Outlet />
    </div>
  )
}

function ConversationRow({ conversation: c, active }: { conversation: ConversationListItem; active: boolean }) {
  const name = contactLabel(c.contact)
  const prefix = c.lastMessageSender ? senderPrefix[c.lastMessageSender] : ''
  return (
    <Link
      to="/inbox/$conversationId"
      params={{ conversationId: c.id }}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex gap-3 rounded-md px-2.5 py-2.5 transition-colors hover:bg-accent/70',
        active && 'bg-accent hover:bg-accent',
      )}
    >
      <ContactAvatar name={name} channel={c.channel} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-medium text-foreground">{name}</span>
          {c.lastMessageAt && (
            <time dateTime={c.lastMessageAt} className="ms-auto shrink-0 text-xs text-faint-foreground tabular-nums">
              {shortTime(c.lastMessageAt)}
            </time>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="line-clamp-1 flex-1 text-[13px] text-muted-foreground">
            {prefix && <span className="text-faint-foreground">{prefix}</span>}
            {c.lastMessage ?? ''}
          </span>
          {needsHuman(c) ? (
            <UserRound className="size-3.5 shrink-0 text-warning" aria-label="Needs a person" />
          ) : (
            <Bot className="size-3.5 shrink-0 text-ai" aria-label="AI is replying" />
          )}
        </div>
      </div>
    </Link>
  )
}

export function InboxEmptyState() {
  return (
    <div className="hidden flex-1 items-center justify-center md:flex">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessagesSquare />
          </EmptyMedia>
          <EmptyTitle>Pick a conversation</EmptyTitle>
          <EmptyDescription>
            Chats with a person icon need a reply from your team. The AI handles the rest.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  )
}
