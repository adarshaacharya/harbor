import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, useParams } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { Bot, Inbox, SearchIcon } from 'lucide-react'
import { useState } from 'react'
import { ConfigDrawer } from '@/components/config-drawer'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import { ThemeSwitch } from '@/components/theme-switch'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { useRealtimeStatus } from '@/context/realtime-provider'
import { conversationsQuery } from '@/lib/api'
import { cn, getDisplayNameInitials } from '@/lib/utils'

export function contactLabel(contact: { name: string | null; phone: string | null }) {
  return contact.name ?? contact.phone ?? 'Unknown'
}

export function InboxLayout() {
  const { data: conversations = [], isPending, error } = useQuery(conversationsQuery)
  const { connected } = useRealtimeStatus()
  const { conversationId } = useParams({ strict: false })
  const [search, setSearch] = useState('')

  const query = search.trim().toLowerCase()
  const filtered = conversations.filter(
    (c) =>
      !query || contactLabel(c.contact).toLowerCase().includes(query) || c.lastMessage?.toLowerCase().includes(query),
  )

  return (
    <>
      <Header>
        <Search className="me-auto" />
        <ThemeSwitch />
        <ConfigDrawer />
        <ProfileDropdown />
      </Header>

      <Main fixed>
        <section className="flex h-full gap-6">
          {/* Conversation list: hidden on small screens while a conversation is open. */}
          <div className={cn('flex w-full flex-col gap-3 sm:w-64 lg:w-80', conversationId && 'hidden sm:flex')}>
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-bold">Inbox</h1>
              <div className="flex items-center gap-2">
                <Badge variant="outline" title={connected ? 'Live updates on' : 'Reconnecting to live updates'}>
                  <span className={cn('size-2 rounded-full', connected ? 'bg-primary' : 'bg-muted-foreground')} />
                  {connected ? 'Live' : 'Reconnecting'}
                </Badge>
                <Badge variant="secondary">{conversations.length}</Badge>
              </div>
            </div>

            <InputGroup>
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Search conversations…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </InputGroup>

            <ScrollArea className="-mx-2 min-h-0 flex-1">
              <div className="flex flex-col gap-1 px-2">
                {isPending &&
                  Array.from({ length: 5 }, (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
                    <Skeleton key={i} className="h-16 w-full" />
                  ))}

                {error && <p className="p-2 text-sm text-destructive">Could not load conversations.</p>}

                {!isPending && !error && filtered.length === 0 && (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Inbox />
                      </EmptyMedia>
                      <EmptyTitle>{query ? 'No matches' : 'No conversations yet'}</EmptyTitle>
                      <EmptyDescription>
                        {query ? 'Try another name or word.' : 'Messages to your connected channels appear here.'}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}

                {filtered.map((c) => {
                  const name = contactLabel(c.contact)
                  return (
                    <Link
                      key={c.id}
                      to="/inbox/$conversationId"
                      params={{ conversationId: c.id }}
                      className="flex gap-3 rounded-md p-2 text-start text-sm hover:bg-accent hover:text-accent-foreground"
                      activeProps={{ className: 'bg-muted' }}
                    >
                      <Avatar>
                        <AvatarFallback>{getDisplayNameInitials(name)}</AvatarFallback>
                      </Avatar>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium">{name}</span>
                          {c.lastMessageAt && (
                            <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                              {formatDistanceToNowStrict(new Date(c.lastMessageAt))}
                            </span>
                          )}
                        </div>
                        <span className="line-clamp-1 text-muted-foreground">{c.lastMessage ?? ''}</span>
                        <div className="flex gap-1">
                          <Badge variant="outline" className="capitalize">
                            {c.channel}
                          </Badge>
                          {c.status !== 'open' && (
                            <Badge variant="secondary" className="capitalize">
                              {c.status}
                            </Badge>
                          )}
                          {c.aiEnabled && (
                            <Badge variant="secondary">
                              <Bot />
                              AI
                            </Badge>
                          )}
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </ScrollArea>
          </div>

          <Outlet />
        </section>
      </Main>
    </>
  )
}

export function InboxEmptyState() {
  return (
    <div className="hidden flex-1 items-center justify-center rounded-md border bg-card sm:flex">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Inbox />
          </EmptyMedia>
          <EmptyTitle>Select a conversation</EmptyTitle>
          <EmptyDescription>Pick a chat on the left to read and reply.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  )
}
