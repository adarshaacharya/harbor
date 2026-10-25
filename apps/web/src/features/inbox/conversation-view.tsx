import type { MessageItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { format, isToday, isYesterday } from 'date-fns'
import { ArrowLeft, ArrowUp, Bot, Info, PanelRight, Sparkles, UserRound } from 'lucide-react'
import { type FormEvent, Fragment, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { conversationsQuery, messagesQuery, sendMessage, setAiEnabled } from '@/lib/api'
import { cn } from '@/lib/utils'
import { CustomerOrders } from '../orders/customer-orders'
import { ContactAvatar, channelMeta, contactLabel } from './channel'
import { CustomerPanel } from './customer-panel'

const senderLabel = { contact: 'Customer', user: 'You', ai: 'AI', system: 'System' } as const
const GROUP_GAP_MS = 5 * 60_000

function dayLabel(date: Date) {
  if (isToday(date)) return 'Today'
  if (isYesterday(date)) return 'Yesterday'
  return format(date, 'EEEE, d MMM')
}

function groupByDay(messages: MessageItem[]) {
  const groups: { day: string; messages: MessageItem[] }[] = []
  for (const m of messages) {
    const day = dayLabel(new Date(m.createdAt))
    const last = groups.at(-1)
    if (last?.day === day) last.messages.push(m)
    else groups.push({ day, messages: [m] })
  }
  return groups
}

/** Consecutive messages from the same sender within a few minutes read as one block; only the last shows its time. */
function endsRun(messages: MessageItem[], index: number) {
  const current = messages[index]
  const next = messages[index + 1]
  if (!current || !next) return true
  return (
    next.senderType !== current.senderType ||
    new Date(next.createdAt).getTime() - new Date(current.createdAt).getTime() > GROUP_GAP_MS
  )
}

export function ConversationView() {
  const { conversationId } = useParams({ from: '/_authenticated/inbox/$conversationId' })
  const queryClient = useQueryClient()
  const { data: messages = [] } = useQuery(messagesQuery(conversationId))
  const { data: conversations = [] } = useQuery(conversationsQuery)
  const conversation = conversations.find((c) => c.id === conversationId)
  const [text, setText] = useState('')
  const [showDetails, setShowDetails] = useState(true)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['conversations'] })
  const send = useMutation({
    mutationFn: (body: string) => sendMessage(conversationId, { text: body }),
    onSuccess: () => {
      setText('')
      void refresh()
    },
  })
  const toggleAi = useMutation({
    mutationFn: (enabled: boolean) => setAiEnabled(conversationId, enabled),
    onSuccess: refresh,
  })

  function onSubmit(e?: FormEvent) {
    e?.preventDefault()
    if (text.trim() && !send.isPending) send.mutate(text.trim())
  }

  const name = conversation ? contactLabel(conversation.contact) : 'Conversation'
  const aiOn = conversation?.aiEnabled ?? false

  return (
    <div className="flex min-w-0 flex-1">
      <section aria-label={`Conversation with ${name}`} className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
          <Button asChild size="icon-sm" variant="ghost" className="-ms-1 md:hidden">
            <Link to="/inbox" aria-label="Back to inbox">
              <ArrowLeft className="rtl:rotate-180" />
            </Link>
          </Button>
          {conversation && <ContactAvatar name={name} size="sm" />}
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-semibold">{name}</span>
            {conversation && (
              <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                {channelMeta[conversation.channel].label}
                {conversation.contact.phone && ` · ${conversation.contact.phone}`}
              </span>
            )}
          </div>

          {conversation && (
            <div className="ms-auto flex items-center gap-1.5">
              <span
                className={cn(
                  'hidden items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium sm:flex',
                  aiOn ? 'bg-ai-soft text-ai' : 'bg-warning/15 text-warning',
                )}
              >
                {aiOn ? <Bot className="size-3.5" /> : <UserRound className="size-3.5" />}
                {aiOn ? 'AI replying' : 'You’re handling'}
              </span>
              <Button size="sm" variant="outline" disabled={toggleAi.isPending} onClick={() => toggleAi.mutate(!aiOn)}>
                {aiOn ? 'Take over' : 'Hand back to AI'}
              </Button>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="hidden xl:inline-flex"
                    aria-label={showDetails ? 'Hide customer details' : 'Show customer details'}
                    aria-pressed={showDetails}
                    onClick={() => setShowDetails((v) => !v)}
                  >
                    <PanelRight />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{showDetails ? 'Hide details' : 'Show details'}</TooltipContent>
              </Tooltip>
              <Sheet>
                <SheetTrigger asChild>
                  <Button size="icon-sm" variant="ghost" className="xl:hidden" aria-label="Customer details">
                    <Info />
                  </Button>
                </SheetTrigger>
                <SheetContent className="gap-0 overflow-y-auto p-0">
                  <SheetHeader className="border-b">
                    <SheetTitle className="text-sm">Customer</SheetTitle>
                    <SheetDescription className="sr-only">
                      What the AI and your team know about {name}.
                    </SheetDescription>
                  </SheetHeader>
                  <DetailsPanel contactId={conversation.contact.id} />
                </SheetContent>
              </Sheet>
            </div>
          )}
        </header>

        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            <MessageScrollerViewport>
              <MessageScrollerContent className="mx-auto w-full max-w-3xl px-4 py-6">
                {groupByDay(messages).map((group) => (
                  <Fragment key={group.day}>
                    <MessageScrollerItem messageId={`day-${group.day}`}>
                      <div className="my-3 flex items-center gap-3 text-xs text-faint-foreground">
                        <span className="h-px flex-1 bg-border" />
                        {group.day}
                        <span className="h-px flex-1 bg-border" />
                      </div>
                    </MessageScrollerItem>
                    {group.messages.map((m, i) => (
                      <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.senderType === 'user'}>
                        <MessageRow message={m} last={endsRun(group.messages, i)} />
                      </MessageScrollerItem>
                    ))}
                  </Fragment>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>

        <form onSubmit={onSubmit} className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4">
          <div className="rounded-lg border bg-background shadow-xs transition-shadow focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
            <textarea
              aria-label={`Reply to ${name}`}
              placeholder={`Reply to ${name}…`}
              value={text}
              rows={1}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  onSubmit()
                }
              }}
              className="field-sizing-content block max-h-48 min-h-11 w-full resize-none bg-transparent px-3 pt-3 pb-1 text-sm outline-none placeholder:text-faint-foreground"
            />
            <div className="flex items-center gap-2 px-2 pb-2">
              <span className="ps-1 text-xs text-faint-foreground">
                {aiOn ? 'The AI keeps replying until you take over.' : 'Enter to send · Shift+Enter for a new line'}
              </span>
              <Button
                type="submit"
                size="icon-sm"
                className="ms-auto rounded-full"
                disabled={send.isPending || !text.trim()}
                aria-label="Send"
              >
                {send.isPending ? <Spinner /> : <ArrowUp />}
              </Button>
            </div>
          </div>
          {send.error && <p className="mt-1.5 text-xs text-destructive">Not sent: {send.error.message}</p>}
        </form>
      </section>

      {conversation && showDetails && (
        <aside aria-label="Customer details" className="hidden w-80 shrink-0 overflow-y-auto border-s xl:block">
          <DetailsPanel contactId={conversation.contact.id} />
        </aside>
      )}
    </div>
  )
}

function DetailsPanel({ contactId }: { contactId: string }) {
  return (
    <div className="flex flex-col divide-y">
      <CustomerPanel contactId={contactId} />
      <CustomerOrders contactId={contactId} />
    </div>
  )
}

function MessageRow({ message: m, last }: { message: MessageItem; last: boolean }) {
  if (m.senderType === 'system') {
    return (
      <div className="my-3 flex justify-center">
        <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
          {m.content} · {format(new Date(m.createdAt), 'h:mm a')}
        </span>
      </div>
    )
  }

  const inbound = m.direction === 'inbound'
  const failed = m.status === 'failed'
  return (
    <div className={cn('flex flex-col', inbound ? 'items-start' : 'items-end', last ? 'mb-3' : 'mb-0.5')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap sm:max-w-[75%]',
          inbound && 'bg-muted text-foreground',
          m.senderType === 'ai' && 'bg-ai-soft text-foreground ring-1 ring-ai/15 ring-inset',
          m.senderType === 'user' && 'bg-primary text-primary-foreground',
          last && (inbound ? 'rounded-bl-md' : 'rounded-br-md'),
          failed && 'opacity-60',
        )}
      >
        {m.content}
      </div>
      {last && (
        <span className="mt-1 flex items-center gap-1 px-1 text-[11px] text-faint-foreground">
          {m.senderType === 'ai' && <Sparkles className="size-3 text-ai" />}
          {senderLabel[m.senderType]} · {format(new Date(m.createdAt), 'h:mm a')}
          {!inbound && m.status !== 'sent' && m.status !== 'received' && (
            <span className={cn(failed && 'font-medium text-destructive')}>· {failed ? 'Not sent' : m.status}</span>
          )}
        </span>
      )}
    </div>
  )
}
