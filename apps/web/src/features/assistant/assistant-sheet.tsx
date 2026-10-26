import type { PlaygroundTurn } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { ArrowUp, CircleCheck, LoaderCircle, RotateCcw, ShieldQuestion, Sparkles } from 'lucide-react'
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
import { askAssistant } from '@/lib/api'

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

type Turn = PlaygroundTurn & { error?: boolean; tools?: string[]; confirm?: boolean }

/** "Ask your shop": questions about chats, orders, sales and stock, and confirmed changes, from anywhere. */
export function AssistantSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')

  const ask = useMutation({
    mutationFn: (history: Turn[]) =>
      askAssistant(history.filter((t) => !t.error).map(({ role, content }) => ({ role, content }))),
    onSuccess: (reply) => {
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          content: reply.text || '(no answer)',
          tools: reply.tools,
          confirm: reply.needsConfirmation,
        },
      ])
      // A confirmed change may have touched orders, stock or chats on screen.
      if (reply.tools.some((name) => /update|set|message|order/i.test(name))) void queryClient.invalidateQueries()
    },
    onError: (err) => setTurns((t) => [...t, { role: 'assistant', content: err.message, error: true }]),
  })

  function send(message = text) {
    const content = message.trim()
    if (!content || ask.isPending) return
    // Answering a pending change settles it; its buttons go.
    const next = [...turns.map((t) => ({ ...t, confirm: false })), { role: 'user' as const, content }]
    setTurns(next)
    setText('')
    ask.mutate(next)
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

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <div className="flex items-center gap-2 pe-8">
            <SheetTitle className="flex flex-1 items-center gap-2">
              <Sparkles className="size-4 text-ai" />
              Ask your shop
            </SheetTitle>
            {turns.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setTurns([])} disabled={ask.isPending}>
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
                <MessageScrollerContent aria-busy={ask.isPending} className="gap-5 px-4 py-4">
                  {turns.length === 0 && (
                    <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
                      <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
                        <Sparkles className="size-5" />
                      </span>
                      <p className="text-[13px] text-muted-foreground">
                        Ask about your shop, or tell it what to change. Try one of these:
                      </p>
                    </div>
                  )}
                  {turns.map((turn, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
                    <MessageScrollerItem key={i} messageId={String(i)} scrollAnchor={turn.role === 'user'}>
                      {turn.role === 'user' ? (
                        <Message align="end">
                          <MessageContent>
                            <Bubble align="end" variant="muted">
                              <BubbleContent>{turn.content}</BubbleContent>
                            </Bubble>
                          </MessageContent>
                        </Message>
                      ) : (
                        <Message>
                          <MessageContent className="gap-3">
                            {turn.tools && turn.tools.length > 0 && (
                              <Trace>
                                {[...new Set(turn.tools)].map((tool) => (
                                  <TraceLine key={tool}>
                                    <TraceIcon>
                                      <CircleCheck />
                                    </TraceIcon>
                                    <TraceTitle>{TOOL_LABEL[tool] ?? tool}</TraceTitle>
                                  </TraceLine>
                                ))}
                              </Trace>
                            )}
                            {turn.error ? (
                              <Bubble variant="destructive">
                                <BubbleContent>{turn.content}</BubbleContent>
                              </Bubble>
                            ) : (
                              <div className="text-[13px] leading-relaxed text-foreground">
                                <Rich text={turn.content} onLink={go} />
                              </div>
                            )}
                            {turn.confirm && i === turns.length - 1 && (
                              <Item variant="outline" size="sm" className="bg-ai-soft/50">
                                <ItemMedia variant="icon">
                                  <ShieldQuestion />
                                </ItemMedia>
                                <ItemContent>
                                  <ItemTitle>Make this change?</ItemTitle>
                                  <ItemDescription>Nothing changes until you say so.</ItemDescription>
                                </ItemContent>
                                <ItemActions>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={ask.isPending}
                                    onClick={() => send('No, cancel that.')}
                                  >
                                    Cancel
                                  </Button>
                                  <Button size="sm" disabled={ask.isPending} onClick={() => send('Yes, go ahead.')}>
                                    Go ahead
                                  </Button>
                                </ItemActions>
                              </Item>
                            )}
                          </MessageContent>
                        </Message>
                      )}
                    </MessageScrollerItem>
                  ))}
                  {ask.isPending && (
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
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        </div>

        <div className="flex flex-col gap-2 border-t p-3">
          {turns.length === 0 && (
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
                <InputGroupButton
                  type="submit"
                  size="icon-sm"
                  variant="default"
                  className="ms-auto rounded-full"
                  aria-label="Ask"
                  disabled={!text.trim() || ask.isPending}
                >
                  <ArrowUp />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  )
}
