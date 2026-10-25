import type { MessageItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from '@tanstack/react-router'
import { format, isToday, isYesterday } from 'date-fns'
import { ArrowLeft, Bot, IdCard, SendHorizontal, UserRound } from 'lucide-react'
import { type FormEvent, Fragment, useState } from 'react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Marker, MarkerContent } from '@/components/ui/marker'
import { Message, MessageContent, MessageFooter } from '@/components/ui/message'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { conversationsQuery, messagesQuery, sendMessage, setAiEnabled } from '@/lib/api'
import { getDisplayNameInitials } from '@/lib/utils'
import { CustomerOrders } from '../orders/customer-orders'
import { CustomerPanel } from './customer-panel'
import { contactLabel } from './inbox-layout'

const senderLabel = { contact: 'Customer', user: 'You', ai: 'AI', system: 'System' } as const

function dayLabel(date: Date) {
  if (isToday(date)) return 'Today'
  if (isYesterday(date)) return 'Yesterday'
  return format(date, 'd MMM yyyy')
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

export function ConversationView() {
  const { conversationId } = useParams({ from: '/_authenticated/inbox/$conversationId' })
  const queryClient = useQueryClient()
  const { data: messages = [] } = useQuery(messagesQuery(conversationId))
  const { data: conversations = [] } = useQuery(conversationsQuery)
  const conversation = conversations.find((c) => c.id === conversationId)
  const [text, setText] = useState('')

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

  return (
    <div className="flex min-w-0 flex-1 gap-4">
      <div className="flex min-w-0 flex-1 flex-col rounded-md border bg-card">
        <div className="flex items-center gap-3 border-b p-3">
          <Button asChild size="icon-sm" variant="ghost" className="sm:hidden">
            <Link to="/inbox" aria-label="Back to inbox">
              <ArrowLeft className="rtl:rotate-180" />
            </Link>
          </Button>
          <Avatar>
            <AvatarFallback>{getDisplayNameInitials(name)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{name}</span>
            <span className="truncate text-xs text-muted-foreground capitalize">
              {conversation?.contact.phone} · {conversation?.channel}
            </span>
          </div>
          {conversation && (
            <div className="ms-auto flex items-center gap-2">
              <Badge variant={conversation.aiEnabled ? 'default' : 'secondary'} className="hidden md:inline-flex">
                {conversation.aiEnabled ? 'AI replying' : 'Human handling'}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                disabled={toggleAi.isPending}
                onClick={() => toggleAi.mutate(!conversation.aiEnabled)}
              >
                {conversation.aiEnabled ? <UserRound data-icon="inline-start" /> : <Bot data-icon="inline-start" />}
                {conversation.aiEnabled ? 'Take over' : 'Hand back to AI'}
              </Button>
              <Sheet>
                <SheetTrigger asChild>
                  <Button size="icon-sm" variant="outline" className="xl:hidden" aria-label="Customer details">
                    <IdCard />
                  </Button>
                </SheetTrigger>
                <SheetContent className="overflow-y-auto">
                  <SheetHeader>
                    <SheetTitle>Customer</SheetTitle>
                    <SheetDescription>What the AI and your team know about this customer.</SheetDescription>
                  </SheetHeader>
                  <CustomerPanel contactId={conversation.contact.id} />
                  <Separator />
                  <CustomerOrders contactId={conversation.contact.id} />
                </SheetContent>
              </Sheet>
            </div>
          )}
        </div>

        <MessageScrollerProvider autoScroll>
          <MessageScroller className="min-h-0 flex-1">
            <MessageScrollerViewport>
              <MessageScrollerContent className="p-4">
                {groupByDay(messages).map((group) => (
                  <Fragment key={group.day}>
                    <MessageScrollerItem messageId={`day-${group.day}`}>
                      <Marker variant="separator">
                        <MarkerContent>{group.day}</MarkerContent>
                      </Marker>
                    </MessageScrollerItem>
                    {group.messages.map((m) =>
                      m.senderType === 'system' ? (
                        <MessageScrollerItem key={m.id} messageId={m.id}>
                          <Marker className="justify-center py-1 text-xs">
                            <MarkerContent>
                              {m.content} · {format(new Date(m.createdAt), 'h:mm a')}
                            </MarkerContent>
                          </Marker>
                        </MessageScrollerItem>
                      ) : (
                        <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.senderType === 'user'}>
                          <Message align={m.direction === 'inbound' ? 'start' : 'end'}>
                            <MessageContent>
                              <Bubble
                                align={m.direction === 'inbound' ? 'start' : 'end'}
                                variant={
                                  m.direction === 'inbound' ? 'muted' : m.senderType === 'ai' ? 'tinted' : 'default'
                                }
                              >
                                <BubbleContent className="whitespace-pre-wrap">{m.content}</BubbleContent>
                              </Bubble>
                              <MessageFooter>
                                {senderLabel[m.senderType]} · {format(new Date(m.createdAt), 'h:mm a')}
                                {m.direction === 'outbound' && m.status !== 'sent' && ` · ${m.status}`}
                              </MessageFooter>
                            </MessageContent>
                          </Message>
                        </MessageScrollerItem>
                      ),
                    )}
                  </Fragment>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton />
          </MessageScroller>
        </MessageScrollerProvider>

        <form onSubmit={onSubmit} className="border-t p-3">
          <InputGroup>
            <InputGroupTextarea
              placeholder="Type a reply…"
              value={text}
              rows={2}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  onSubmit()
                }
              }}
            />
            <InputGroupAddon align="block-end">
              <span className="text-xs text-muted-foreground">Enter to send, Shift+Enter for a new line</span>
              <InputGroupButton
                type="submit"
                size="sm"
                variant="default"
                className="ms-auto"
                disabled={send.isPending || !text.trim()}
              >
                {send.isPending ? <Spinner data-icon="inline-start" /> : <SendHorizontal data-icon="inline-start" />}
                Send
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>

      {conversation && (
        <aside className="hidden w-80 shrink-0 overflow-y-auto rounded-md border bg-card xl:block">
          <CustomerPanel contactId={conversation.contact.id} />
          <Separator />
          <CustomerOrders contactId={conversation.contact.id} />
        </aside>
      )}
    </div>
  )
}
