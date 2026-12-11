import { attachmentLabel, CHANNELS, type ConversationListItem } from '@harbor/shared'
import { type QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, Outlet, useNavigate, useParams } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Bot, Check, Flag, Image, Inbox, ListFilter, MessagesSquare, SearchIcon, UserRound, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAiReplying } from '@/context/ai-replying'
import { useRealtimeStatus } from '@/context/realtime-provider'
import { useAgents } from '@/features/agents/use-agents'
import { useListKeys } from '@/hooks/use-list-keys'
import {
  bulkConversations,
  conversationCountsQuery,
  conversationListQuery,
  inboxesQuery,
  labelsQuery,
  uniqueById,
} from '@/lib/api'
import { prefetch } from '@/lib/prefetch'
import { cn } from '@/lib/utils'
import type { InboxSearch } from '@/routes/_authenticated/inbox/route'
import { ContactAvatar, channelMeta, contactLabel, shortTime } from './channel'
import { AgentAvatar, LabelChip, useLabelColors } from './pickers'

export { contactLabel } from './channel'

const route = getRouteApi('/_authenticated/inbox')

// "Handed over" is chats the AI handed over: every view, handled by a person. Unassigned is in Filter.
const views = [
  { value: 'needsYou', label: 'Handed over' },
  { value: 'mine', label: 'Mine' },
  { value: 'all', label: 'All' },
] as const

const statusLabel = { active: 'Active', snoozed: 'Snoozed', resolved: 'Resolved', all: 'All statuses' } as const
const senderPrefix = { user: 'You:', ai: 'AI:', system: '', contact: '' } as const

/** A chat row's usual height, the list's padding, and how near the end the next page loads. */
const ROW_PX = 60
const LIST_PADDING_PX = 6
const LOAD_MORE_PX = 600

type Filters = InboxSearch & { view: NonNullable<InboxSearch['view']>; status: NonNullable<InboxSearch['status']> }

/** The URL's filters with the defaults filled in: All, Active. */
const withDefaults = (raw: InboxSearch): Filters => ({
  ...raw,
  view: raw.view ?? 'all',
  status: raw.status ?? 'active',
})

/** What the inbox list shows first, for its route loader. */
export function preloadInbox(queryClient: QueryClient, raw: InboxSearch) {
  const search = withDefaults(raw)
  prefetch(
    queryClient,
    conversationListQuery(search),
    conversationCountsQuery(search.status),
    labelsQuery,
    inboxesQuery,
  )
}

export function InboxLayout() {
  const raw = route.useSearch()
  const search = withDefaults(raw)
  const navigate = route.useNavigate()
  const { connected } = useRealtimeStatus()
  const { conversationId } = useParams({ strict: false })

  const setSearch = (patch: Partial<InboxSearch>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })

  const list = useInfiniteQuery(conversationListQuery(search))
  const conversations = uniqueById(list.data?.pages.flatMap((p) => p.items) ?? [])
  const { isPending, error } = list
  // Only the rows in view are drawn; the next page loads as the end comes near.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const rows = useVirtualizer({
    count: conversations.length,
    getScrollElement: () => scroller,
    estimateSize: () => ROW_PX,
    getItemKey: (i) => conversations[i]?.id ?? i,
    paddingStart: LIST_PADDING_PX,
    paddingEnd: LIST_PADDING_PX,
    overscan: 8,
    useFlushSync: false,
  })
  const loadMore = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_MORE_PX
    if (nearEnd && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
  }
  // Chats picked for one action at once; only ones still in the list count.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const selected = conversations.filter((c) => picked.has(c.id)).map((c) => c.id)
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const { data: counts } = useQuery(conversationCountsQuery(search.status))
  // j / k move through the list, Esc closes the chat.
  const go = useNavigate()
  useListKeys(
    conversations.map((c) => c.id),
    conversationId,
    (id) =>
      void (id
        ? go({ to: '/inbox/$conversationId', params: { conversationId: id }, search: true })
        : go({ to: '/inbox', search: true })),
    (index) => rows.scrollToIndex(index, { align: 'auto' }),
  )

  // Type freely; the server search runs once typing pauses.
  const [query, setQuery] = useState(search.q ?? '')
  useEffect(() => {
    const timer = setTimeout(() => {
      if ((search.q ?? '') !== query.trim()) setSearch({ q: query.trim() || undefined })
    }, 250)
    return () => clearTimeout(timer)
  })

  // The Handed over tab is a handler filter; it isn't counted or shown again as a chip.
  const needsYouTab = search.handler === 'human' && search.view === 'all'
  const activeFilters = [
    search.channel,
    search.label,
    needsYouTab ? undefined : search.handler,
    search.review,
    search.view === 'unassigned' ? 'unassigned' : undefined,
  ].filter(Boolean).length

  return (
    <div className="flex min-h-0 flex-1">
      {/* Conversation list. On phones it hides while a conversation is open. */}
      <section
        aria-label="Conversations"
        className={cn('flex w-full shrink-0 flex-col border-e md:w-80 lg:w-[22rem]', conversationId && 'max-md:hidden')}
      >
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">Inbox</h1>
          {/* Live updates are the normal state; only a dropped connection is worth showing. */}
          {!connected && (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-1.5 animate-pulse rounded-full bg-warning" />
              Reconnecting
            </span>
          )}
          <span className="flex-1" />
          {/* Chats a quality check flagged; checked chats are usually resolved, so this looks at every status. */}
          {(counts?.needsLook ?? 0) > 0 && !search.review && (
            <button
              type="button"
              onClick={() => setSearch({ review: 'needs-look', status: 'all' })}
              className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap text-warning-foreground transition-colors hover:bg-warning/10"
            >
              <Flag className="size-3.5 text-warning" />
              {counts?.needsLook} to check
            </button>
          )}
          <FilterMenu search={search} onChange={setSearch} activeCount={activeFilters} />
        </header>
        <BrokenChannels />

        <div className="flex shrink-0 flex-col gap-2 border-b p-2">
          <div role="tablist" aria-label="Views" className="flex gap-1">
            {views.map((v) => {
              const needsYou = v.value === 'needsYou'
              const selected = needsYou
                ? needsYouTab
                : v.value === 'mine'
                  ? search.view === 'mine'
                  : search.view !== 'mine' && !needsYouTab
              const count = counts?.[v.value]
              return (
                <button
                  key={v.value}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() =>
                    setSearch(
                      needsYou
                        ? { view: 'all', handler: 'human' }
                        : { view: v.value, handler: search.handler === 'human' ? undefined : search.handler },
                    )
                  }
                  className={cn(
                    'flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
                    selected && 'bg-accent font-medium text-accent-foreground',
                  )}
                >
                  {v.label}
                  {count !== undefined && (needsYou ? count > 0 : true) && (
                    <span
                      className={cn(
                        'tabular-nums',
                        needsYou
                          ? 'rounded-full bg-warning/15 px-1.5 text-warning-foreground'
                          : 'text-faint-foreground',
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint-foreground" />
            <input
              type="search"
              aria-label="Search conversations"
              placeholder="Search names, phones and messages"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8 w-full rounded-md bg-muted ps-8 pe-2 text-[13px] outline-none placeholder:text-faint-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          {(search.status !== 'active' || activeFilters > 0) && <ActiveFilters search={search} onChange={setSearch} />}
        </div>

        <div ref={setScroller} onScroll={loadMore} className="min-h-0 flex-1 overflow-y-auto">
          {isPending && (
            <div className="flex flex-col gap-1 p-2">
              {Array.from({ length: 6 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
                <Skeleton key={i} className="h-15 w-full" />
              ))}
            </div>
          )}

          {error && <p className="p-4 text-[13px] text-destructive">Could not load conversations.</p>}

          {!isPending && !error && conversations.length === 0 && (
            <Empty className="py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox />
                </EmptyMedia>
                <EmptyTitle>
                  {search.q ? 'No matches' : search.view === 'mine' ? 'Nothing assigned to you' : 'All clear'}
                </EmptyTitle>
                <EmptyDescription>
                  {search.q
                    ? 'Try another name, phone number or word.'
                    : search.view === 'mine'
                      ? 'Conversations you take over or are assigned land here.'
                      : 'No conversations match this view.'}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}

          <ul aria-label="Conversations" className="relative mx-1.5" style={{ height: rows.getTotalSize() }}>
            {rows.getVirtualItems().map((row) => {
              const c = conversations[row.index]
              if (!c) return null
              return (
                <li
                  key={row.key}
                  data-index={row.index}
                  ref={rows.measureElement}
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  <ConversationRow
                    conversation={c}
                    active={c.id === conversationId}
                    selected={picked.has(c.id)}
                    selecting={selected.length > 0}
                    onToggle={() => toggle(c.id)}
                  />
                </li>
              )
            })}
          </ul>
          {list.isFetchingNextPage && (
            <div className="flex justify-center pb-3 text-muted-foreground">
              <Spinner />
            </div>
          )}
        </div>
        {selected.length > 0 && <BulkBar ids={selected} onClear={() => setPicked(new Set())} />}
      </section>

      <Outlet />
    </div>
  )
}

function FilterMenu({
  search,
  onChange,
  activeCount,
}: {
  search: Filters
  onChange: (patch: Partial<InboxSearch>) => void
  activeCount: number
}) {
  const { data: labels = [] } = useQuery(labelsQuery)
  const tick = (on: boolean) => (on ? <Check className="ms-auto size-3.5" /> : null)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-muted-foreground">
          <ListFilter className="size-3.5" />
          Filter
          {activeCount > 0 && (
            <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground tabular-nums">
              {activeCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Status</DropdownMenuLabel>
        {(['active', 'snoozed', 'resolved', 'all'] as const).map((s) => (
          <DropdownMenuItem key={s} onClick={() => onChange({ status: s })}>
            {statusLabel[s]}
            {tick(search.status === s)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Channel</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onClick={() => onChange({ channel: undefined })}>
              Any channel
              {tick(!search.channel)}
            </DropdownMenuItem>
            {CHANNELS.map((ch) => (
              <DropdownMenuItem key={ch} onClick={() => onChange({ channel: ch })}>
                {channelMeta[ch].label}
                {tick(search.channel === ch)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Label</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
            <DropdownMenuItem onClick={() => onChange({ label: undefined })}>
              Any label
              {tick(!search.label)}
            </DropdownMenuItem>
            {labels.map((l) => (
              <DropdownMenuItem key={l.id} onClick={() => onChange({ label: l.name })}>
                <span className="size-2 rounded-full" style={{ backgroundColor: l.color }} />
                {l.name}
                {tick(search.label === l.name)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          onClick={() => onChange({ view: search.view === 'unassigned' ? 'all' : 'unassigned', handler: undefined })}
        >
          Unassigned only
          {tick(search.view === 'unassigned')}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Handled by</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onClick={() => onChange({ handler: undefined })}>
              Anyone
              {tick(!search.handler)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChange({ handler: 'ai' })}>
              <Bot />
              AI
              {tick(search.handler === 'ai')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChange({ handler: 'human' })}>
              <UserRound className="text-warning" />
              Handed over
              {tick(search.handler === 'human')}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Removable chips for every filter that narrows the list. */
function ActiveFilters({ search, onChange }: { search: Filters; onChange: (patch: Partial<InboxSearch>) => void }) {
  const colorFor = useLabelColors()
  const chip = (label: string, clear: () => void) => (
    <button
      type="button"
      onClick={clear}
      className="inline-flex h-6 items-center gap-1 rounded-full bg-accent px-2 text-xs text-accent-foreground hover:bg-accent/70"
    >
      {label}
      <X className="size-3 text-muted-foreground" />
    </button>
  )
  return (
    <div className="flex flex-wrap items-center gap-1">
      {search.status !== 'active' && chip(statusLabel[search.status], () => onChange({ status: 'active' }))}
      {search.channel && chip(channelMeta[search.channel].label, () => onChange({ channel: undefined }))}
      {search.label && (
        <button
          type="button"
          onClick={() => onChange({ label: undefined })}
          className="inline-flex items-center gap-0.5"
        >
          <LabelChip name={search.label} color={colorFor(search.label)} className="h-6 bg-accent text-xs" />
        </button>
      )}
      {search.handler &&
        !(search.handler === 'human' && search.view === 'all') &&
        chip(search.handler === 'ai' ? 'AI replying' : 'Handed over', () => onChange({ handler: undefined }))}
      {search.review && chip('Needs a look', () => onChange({ review: undefined, status: 'active' }))}
      {search.view === 'unassigned' && chip('Unassigned', () => onChange({ view: 'all' }))}
    </div>
  )
}

/** Many chats at once: close them after a broadcast's "thanks", or mark them read. */
function BulkBar({ ids, onClear }: { ids: string[]; onClear: () => void }) {
  const queryClient = useQueryClient()
  const run = useMutation({
    mutationFn: (action: 'resolve' | 'read') => bulkConversations({ ids, action }),
    onSuccess: ({ done }, action) => {
      toast.success(action === 'resolve' ? `Resolved ${done} ${done === 1 ? 'chat' : 'chats'}` : 'Marked read')
      void queryClient.invalidateQueries({ queryKey: ['conversation-list'] })
      void queryClient.invalidateQueries({ queryKey: ['conversation-counts'] })
      onClear()
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <div role="toolbar" aria-label="Selected chats" className="flex shrink-0 items-center gap-1.5 border-t px-3 py-2">
      <span className="flex-1 text-[13px] font-medium tabular-nums">{ids.length} selected</span>
      <Button size="sm" variant="ghost" disabled={run.isPending} onClick={() => run.mutate('read')}>
        Mark read
      </Button>
      <Button size="sm" disabled={run.isPending} onClick={() => run.mutate('resolve')}>
        <Check data-icon="inline-start" />
        Resolve
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Clear selection" onClick={onClear}>
        <X />
      </Button>
    </div>
  )
}

function ConversationRow({
  conversation: c,
  active,
  selected,
  selecting,
  onToggle,
}: {
  conversation: ConversationListItem
  active: boolean
  selected: boolean
  selecting: boolean
  onToggle: () => void
}) {
  const colorFor = useLabelColors()
  const agentName = useAgents().nameOf('sales')
  const name = contactLabel(c.contact)
  const prefix = c.lastMessageSender ? senderPrefix[c.lastMessageSender] : ''
  const unread = c.unreadCount > 0 && !active
  // Worth a glance only while the chat is open and nobody has sold yet.
  const ready = c.buying === 'ready' && c.status !== 'resolved'
  // The AI is writing a reply here right now (live from the worker): the preview says so, as chat apps show typing.
  const writing = useAiReplying(c.id)

  return (
    <Link
      to="/inbox/$conversationId"
      params={{ conversationId: c.id }}
      search={true}
      data-row-id={c.id}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex gap-3 rounded-md px-2.5 py-2.5 transition-colors hover:bg-accent/70',
        (active || selected) && 'bg-accent hover:bg-accent',
      )}
    >
      {/* The avatar turns into a tick box on hover, and stays one while any chat is picked. */}
      <span className="relative size-9 shrink-0">
        <span className={cn((selected || selecting) && 'invisible', 'group-hover:invisible')}>
          <ContactAvatar name={name} channel={c.channel} />
        </span>
        <span
          className={cn(
            'absolute inset-0 flex items-center justify-center',
            !(selected || selecting) && 'invisible group-hover:visible',
          )}
        >
          <Checkbox
            checked={selected}
            aria-label={`Select ${name}`}
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onToggle()
            }}
          />
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline gap-2">
          <span className={cn('truncate text-[13px] text-foreground', unread ? 'font-semibold' : 'font-medium')}>
            {name}
          </span>
          {c.lastMessageAt && (
            <time
              dateTime={c.lastMessageAt}
              className={cn('ms-auto shrink-0 text-xs tabular-nums', unread ? 'text-primary' : 'text-faint-foreground')}
            >
              {shortTime(c.lastMessageAt)}
            </time>
          )}
        </div>
        <div className="flex items-center gap-2">
          {writing ? (
            <span className="line-clamp-1 flex-1 text-[13px]">
              <span className="shimmer">{agentName} is writing…</span>
            </span>
          ) : (
            // The message sets the line's direction (Arabic reads right to left); the "You:" prefix doesn't count, and
            // its space sits outside it so it lands between prefix and message either way.
            <span
              dir="auto"
              className={cn('line-clamp-1 flex-1 text-[13px]', unread ? 'text-foreground' : 'text-muted-foreground')}
            >
              {prefix && (
                <span dir="ltr" className="text-faint-foreground">
                  {prefix}
                </span>
              )}
              {prefix && ' '}
              {c.lastMessageAttachment && (
                <Image
                  aria-hidden
                  className="me-1 inline size-3.5 -translate-y-px align-middle text-faint-foreground"
                />
              )}
              {c.lastMessage || (c.lastMessageAttachment ? attachmentLabel(c.lastMessageAttachment) : '')}
            </span>
          )}
          {unread ? (
            <span className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
              {c.unreadCount > 99 ? '99+' : c.unreadCount}
              <span className="sr-only"> unread</span>
            </span>
          ) : c.aiEnabled ? (
            <span title={writing ? `${agentName} is writing` : `${agentName} replying`} className="shrink-0">
              <AgentAvatar name={agentName} working={writing} className="size-4.5 text-[9px]" />
            </span>
          ) : c.assignee ? null : (
            <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-warning/15 px-1.5 text-[11px] font-medium text-warning-foreground">
              Handed over
            </span>
          )}
        </div>
        {(c.labels.length > 0 || (c.assignee && !c.aiEnabled) || c.status === 'resolved' || c.review || ready) && (
          <div className="mt-1 flex items-center gap-1 overflow-hidden">
            {ready && (
              <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-success/12 px-1.5 text-[11px] font-medium text-success-foreground">
                Ready to buy
              </span>
            )}
            {c.review && (
              <span
                title={c.review.summary}
                className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-warning/12 px-1.5 text-[11px] text-warning-foreground"
              >
                <Flag className="size-3" />
                Check
              </span>
            )}
            {c.status === 'resolved' && (
              <span className="inline-flex h-5 items-center gap-1 rounded-full bg-success/12 px-1.5 text-[11px] text-success">
                <Check className="size-3" />
                Resolved
              </span>
            )}
            {c.labels.slice(0, 2).map((l) => (
              <LabelChip key={l} name={l} color={colorFor(l)} />
            ))}
            {c.labels.length > 2 && <span className="text-[11px] text-faint-foreground">+{c.labels.length - 2}</span>}
            {/* The person handling it; while the sales agent handles a chat its avatar is shown above instead. */}
            {c.assignee && !c.aiEnabled && (
              <span className="ms-auto shrink-0" title={`${c.assignee.name} has it`}>
                <ContactAvatar name={c.assignee.name} size="sm" className="[&>span]:size-5 [&>span]:text-[9px]" />
              </span>
            )}
          </div>
        )}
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
          <EmptyDescription>Chats the AI handed over wait here for a person.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  )
}

/** A channel that can't send: one line above the list, so replies don't quietly pile up unsent. */
function BrokenChannels() {
  const { data: inboxes = [] } = useQuery(inboxesQuery)
  const broken = inboxes.filter((i) => i.problem)
  if (broken.length === 0) return null
  return (
    <div className="flex flex-col gap-1 border-b bg-destructive/[0.06] px-3 py-2 text-[13px]">
      {broken.map((i) => (
        <p key={i.id} className="flex items-start gap-2 text-destructive">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-destructive" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{channelMeta[i.channel].label} can’t send replies.</span>{' '}
            <span className="line-clamp-2 text-destructive/80">{i.problem}</span>
          </span>
          <Link to="/settings/channels" className="shrink-0 font-medium underline underline-offset-2">
            Fix
          </Link>
        </p>
      ))}
    </div>
  )
}
