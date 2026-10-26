import { useChat } from '@ai-sdk/react'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import type { UIMessage } from 'ai'
import { ArrowUp, LoaderCircle, RotateCcw, ShieldQuestion, Sparkles, Square } from 'lucide-react'
import { Fragment, type KeyboardEvent, type ReactNode, useState } from 'react'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item'
import { Message, MessageContent } from '@/components/ui/message'
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { AgentSteps, agentTransport, isToolPart, messageText, toolName } from './chat-parts'

const STARTERS = [
  'How were sales this week?',
  'Which chats are waiting for a reply?',
  'What is running low on stock?',
  'Show orders awaiting approval',
]

/** **bold** and [label](/app/path) links, the only formatting the assistant uses. */
function Rich({ text, onLink }: { text: string; onLink: (href: string) => void }) {
  const lines = text.split('\n')
  return (
    <>
      {lines.map((line, i) => {
        const parts: ReactNode[] = []
        const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g
        let last = 0
        for (const m of line.matchAll(pattern)) {
          if (m.index > last) parts.push(line.slice(last, m.index))
          if (m[1] && m[2]) {
            const href = m[2]
            parts.push(
              href.startsWith('/') ? (
                <button
                  key={m.index}
                  type="button"
                  onClick={() => onLink(href)}
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {m[1]}
                </button>
              ) : (
                <a
                  key={m.index}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {m[1]}
                </a>
              ),
            )
          } else if (m[3]) parts.push(<strong key={m.index}>{m[3]}</strong>)
          last = m.index + m[0].length
        }
        parts.push(line.slice(last))
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines of one fixed reply
          <Fragment key={i}>
            {parts}
            {i < lines.length - 1 && <br />}
          </Fragment>
        )
      })}
    </>
  )
}

const TOOL_LABEL: Record<string, string> = {
  shopStats: 'Looked at sales and chats',
  findOrders: 'Looked up orders',
  findCustomers: 'Looked up customers',
  findChats: 'Looked through chats',
  stockLevels: 'Checked stock',
  updateStock: 'Stock change',
  updatePrice: 'Price change',
  orderAction: 'Order change',
  setAi: 'AI switch',
  messageCustomer: 'Message to a customer',
}

/** Tools that change something are called first with confirmed=false (a preview), then with true after a yes. */
const CHANGE_TOOLS = new Set(['updateStock', 'updatePrice', 'orderAction', 'setAi', 'messageCustomer'])

/** The turn ends on a preview that waits for a yes. */
function awaitsConfirmation(message: UIMessage) {
  return message.parts.some(
    (p) =>
      isToolPart(p) &&
      CHANGE_TOOLS.has(toolName(p)) &&
      p.state === 'output-available' &&
      (p.input as { confirmed?: boolean } | undefined)?.confirmed === false,
  )
}

/** "Ask your shop": questions about chats, orders, sales and stock, and confirmed changes, from anywhere. */
export function AssistantSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const { messages, sendMessage, status, setMessages, error, stop } = useChat({
    transport: agentTransport('/api/ai/assistant/stream'),
    onFinish: ({ message }) => {
      // A confirmed change may have touched orders, stock or chats on screen.
      const changed = message.parts.some(
        (p) => isToolPart(p) && CHANGE_TOOLS.has(toolName(p)) && (p.input as { confirmed?: boolean })?.confirmed,
      )
      if (changed) void queryClient.invalidateQueries()
    },
  })
  const busy = status === 'submitted' || status === 'streaming'

  function send(message = text) {
    const content = message.trim()
    if (!content || busy) return
    setText('')
    void sendMessage({ text: content })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }
  const go = (href: string) => {
    onOpenChange(false)
    void router.history.push(href)
  }
  const last = messages.at(-1)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <div className="flex items-center gap-2 pe-8">
            <SheetTitle className="flex flex-1 items-center gap-2">
              <Sparkles className="size-4 text-ai" />
              Ask your shop
            </SheetTitle>
            {messages.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  stop()
                  setMessages([])
                }}
              >
                <RotateCcw />
                New
              </Button>
            )}
          </div>
          <SheetDescription>
            Questions about chats, orders, sales and stock. It asks before changing anything.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1">
          <MessageScrollerProvider autoScroll>
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent aria-busy={busy} className="gap-5 px-4 py-4">
                  {messages.length === 0 && (
                    <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
                      <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
                        <Sparkles className="size-5" />
                      </span>
                      <p className="text-[13px] text-muted-foreground">
                        Ask about your shop, or tell it what to change. Try one of these:
                      </p>
                    </div>
                  )}
                  {messages.map((message) => {
                    const streaming = busy && message === last
                    return (
                      <MessageScrollerItem
                        key={message.id}
                        messageId={message.id}
                        scrollAnchor={message.role === 'user'}
                      >
                        {message.role === 'user' ? (
                          <Message align="end">
                            <MessageContent>
                              <Bubble align="end" variant="muted">
                                <BubbleContent>{messageText(message)}</BubbleContent>
                              </Bubble>
                            </MessageContent>
                          </Message>
                        ) : (
                          <Message>
                            <MessageContent className="gap-3">
                              <AgentSteps message={message} streaming={streaming} labels={TOOL_LABEL} />
                              {messageText(message) && (
                                <div className="text-[13px] leading-relaxed text-foreground">
                                  <Rich text={messageText(message)} onLink={go} />
                                </div>
                              )}
                              {!busy && message === last && awaitsConfirmation(message) && (
                                <Item variant="outline" size="sm" className="bg-ai-soft/50">
                                  <ItemMedia variant="icon">
                                    <ShieldQuestion />
                                  </ItemMedia>
                                  <ItemContent>
                                    <ItemTitle>Make this change?</ItemTitle>
                                    <ItemDescription>Nothing changes until you say so.</ItemDescription>
                                  </ItemContent>
                                  <ItemActions>
                                    <Button size="sm" variant="outline" onClick={() => send('No, cancel that.')}>
                                      Cancel
                                    </Button>
                                    <Button size="sm" onClick={() => send('Yes, go ahead.')}>
                                      Go ahead
                                    </Button>
                                  </ItemActions>
                                </Item>
                              )}
                            </MessageContent>
                          </Message>
                        )}
                      </MessageScrollerItem>
                    )
                  })}
                  {status === 'submitted' && (
                    <MessageScrollerItem messageId="thinking">
                      <Trace>
                        <TraceLine status="running">
                          <TraceIcon>
                            <LoaderCircle className="animate-spin" />
                          </TraceIcon>
                          <TraceTitle>Looking into it</TraceTitle>
                        </TraceLine>
                      </Trace>
                    </MessageScrollerItem>
                  )}
                  {error && (
                    <MessageScrollerItem messageId="error">
                      <Bubble variant="destructive">
                        <BubbleContent>{error.message || 'Something went wrong. Try again.'}</BubbleContent>
                      </Bubble>
                    </MessageScrollerItem>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        </div>

        <div className="flex flex-col gap-2 border-t p-3">
          {messages.length === 0 && (
            <div className="flex scrollbar-none gap-2 overflow-x-auto overscroll-x-contain">
              {STARTERS.map((s) => (
                <Button key={s} variant="outline" size="sm" className="shrink-0 rounded-full" onClick={() => send(s)}>
                  {s}
                </Button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              send()
            }}
          >
            <InputGroup>
              <InputGroupTextarea
                aria-label="Ask about your shop"
                rows={1}
                placeholder="Ask anything about your shop…"
                value={text}
                maxLength={4000}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onKeyDown}
                className="max-h-32 min-h-10"
              />
              <InputGroupAddon align="block-end">
                {busy ? (
                  <InputGroupButton
                    type="button"
                    size="icon-sm"
                    variant="outline"
                    className="ms-auto rounded-full"
                    aria-label="Stop"
                    onClick={() => stop()}
                  >
                    <Square className="fill-current" />
                  </InputGroupButton>
                ) : (
                  <InputGroupButton
                    type="submit"
                    size="icon-sm"
                    variant="default"
                    className="ms-auto rounded-full"
                    aria-label="Ask"
                    disabled={!text.trim()}
                  >
                    <ArrowUp />
                  </InputGroupButton>
                )}
              </InputGroupAddon>
            </InputGroup>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  )
}
