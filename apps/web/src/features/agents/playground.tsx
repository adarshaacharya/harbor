import { useChat } from '@ai-sdk/react'
import type { Followed } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowUp, LoaderCircle, MessagesSquare, RotateCcw, Square } from 'lucide-react'
import { type KeyboardEvent, useState } from 'react'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group'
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
import { AgentSteps, agentTransport, messageText } from '@/features/assistant/chat-parts'
import { SaveAsTest } from '@/features/review/save-as-test'
import { agentsQuery, aiSettingsQuery } from '@/lib/api'

const STARTERS = ['Do you have this in XL?', 'How much is delivery to Pokhara?', 'What is your return policy?']

/** What each tool did, in the shop's words (tools only pretend in the playground). */
const describeStep = (name: string, a: Record<string, unknown>): string | undefined =>
  ({
    searchProductsTool: [
      `Searched products for “${a.query ?? ''}”`,
      a.maxPrice ? `up to ${Number(a.maxPrice).toLocaleString('en')}` : '',
      a.options && typeof a.options === 'object' ? Object.values(a.options as Record<string, string>).join(', ') : '',
      a.category ? String(a.category) : '',
    ]
      .filter(Boolean)
      .join(' · '),
    searchKnowledgeTool: `Looked up “${a.query ?? ''}” in the knowledge base`,
    sendProductPhotosTool: 'Attached product photos',
    updateCustomerProfileTool: 'Would save to the customer profile',
    placeOrderTool: 'Would place an order (not saved)',
    checkOrdersTool: 'Checked the customer’s orders',
    addLabelTool: `Would add the label “${a.label ?? ''}”`,
    handoverTool: `Would hand over to a teammate: ${a.reason ?? ''}`,
    skill: `Followed skill “${a.name ?? ''}”`,
    assignChatTool: 'Would assign the chat',
    addNoteTool: 'Would leave a team note',
    scheduleFollowUpTool: `Would follow up in ${a.inHours ?? '?'}h`,
    sendPaymentLinkTool: `Got the payment link for order #${a.orderNumber ?? ''}`,
    askOwnerTool: `Would ask the team: ${a.question ?? ''}`,
    notifyWhenBackTool: 'Would remember to tell them when it is back',
    goalDoneTool: 'Would mark a goal done',
  })[name]

/** The test chat in a side sheet, from an agent’s page. */
export function Playground({
  open,
  onOpenChange,
  agentKey,
  name,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** One of the shop's customer agents to try; the sales agent when left out. */
  agentKey?: string
  name?: string
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle className="pe-8">{name ? `Try ${name}` : 'Try your assistant'}</SheetTitle>
          <SheetDescription>
            Write as a customer. It uses your saved settings, knowledge and products. Nothing is sent or saved.
          </SheetDescription>
        </SheetHeader>
        <PlaygroundChat agentKey={agentKey} />
      </SheetContent>
    </Sheet>
  )
}

/**
 * A chat with the assistant using the saved settings, knowledge and catalogue, streamed as it thinks. Tools
 * that would change anything (orders, labels, handover) only say what they would have done.
 */
export function PlaygroundChat({ onReply, agentKey }: { onReply?: () => void; agentKey?: string }) {
  const [text, setText] = useState('')
  const { messages, sendMessage, status, setMessages, error, stop } = useChat({
    transport: agentTransport(
      agentKey ? `/api/ai/playground/stream?agent=${encodeURIComponent(agentKey)}` : '/api/ai/playground/stream',
    ),
    onFinish: () => onReply?.(),
  })
  const busy = status === 'submitted' || status === 'streaming'
  const last = messages.at(-1)

  function send(message = text) {
    const content = message.trim()
    if (!content || busy) return
    setText('')
    void sendMessage({ text: content })
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {messages.length > 0 && (
        <div className="flex shrink-0 items-center justify-between border-b px-4 py-1.5">
          <span className="text-xs text-muted-foreground">Test chat · nothing is sent</span>
          <SaveAsTest
            className="ms-auto h-7 text-muted-foreground"
            turns={messages
              .map((m) => ({
                role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
                content: messageText(m),
              }))
              .filter((t) => t.content.trim())}
          />
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-muted-foreground"
            onClick={() => {
              stop()
              setMessages([])
            }}
          >
            <RotateCcw data-icon="inline-start" />
            Start over
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <MessageScrollerProvider autoScroll>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent aria-busy={busy} className="gap-5 px-4 py-4 text-[13px]">
                {messages.length === 0 && (
                  <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <MessagesSquare className="size-5" />
                    </span>
                    <p className="text-muted-foreground">Ask what your customers usually ask.</p>
                  </div>
                )}
                {messages.map((message) => {
                  const user = message.role === 'user'
                  const photos = message.parts.flatMap((p) =>
                    p.type === 'data-photos' ? ((p as { data: string[] }).data ?? []) : [],
                  )
                  const reply = messageText(message)
                  return (
                    <MessageScrollerItem key={message.id} messageId={message.id} scrollAnchor={user}>
                      <Message align={user ? 'end' : 'start'}>
                        <MessageContent className="gap-2">
                          {!user && (
                            <AgentSteps
                              message={message}
                              streaming={busy && message === last}
                              labels={{}}
                              describe={describeStep}
                            />
                          )}
                          {photos.length > 0 && (
                            <div className="flex gap-1.5">
                              {photos.map((src) => (
                                <img key={src} src={src} alt="" className="size-20 rounded-lg border object-cover" />
                              ))}
                            </div>
                          )}
                          {reply && (
                            <Bubble align={user ? 'end' : 'start'} variant={user ? 'default' : 'muted'}>
                              <BubbleContent className="whitespace-pre-wrap">{reply}</BubbleContent>
                            </Bubble>
                          )}
                          {!user && <FollowedLine message={message} agentKey={agentKey ?? 'sales'} />}
                        </MessageContent>
                      </Message>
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
                        <TraceTitle>Writing a reply</TraceTitle>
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
              aria-label="Message as a customer"
              rows={1}
              placeholder="Message as a customer…"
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
                  aria-label="Send"
                  disabled={!text.trim()}
                >
                  <ArrowUp />
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>
        </form>
      </div>
    </div>
  )
}

/**
 * Under a reply: which of the agent's own steps it followed, and the reason it handed over, each with its words on
 * hover. The Sales agent's steps are its rules, and its reasons its "never do or discuss" lines.
 */
function FollowedLine({ message, agentKey }: { message: { parts: { type: string }[] }; agentKey: string }) {
  const followed = message.parts.find((p) => p.type === 'data-followed') as { data?: Followed } | undefined
  const { data: agents } = useQuery(agentsQuery)
  const { data: settings } = useQuery({ ...aiSettingsQuery, enabled: agentKey === 'sales' })
  const data = followed?.data
  if (!data) return null
  const agent = agents?.find((a) => a.id === agentKey)
  const sales = agentKey === 'sales'
  const reasons = sales
    ? (settings?.avoid ?? '')
        .split('\n')
        .map((l) => l.replace(/^\s*[-•*]\s*/, '').trim())
        .filter(Boolean)
    : (agent?.handOver ?? [])
  const reason = data.handOver ? reasons[data.handOver - 1] : undefined
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {data.steps.length > 0 && (
        <>
          <span>Followed</span>
          {data.steps.map((n) => (
            <span
              key={n}
              title={agent?.steps[n - 1]}
              className="rounded-[5px] px-1.5 font-mono text-[10.5px] text-foreground ring-1 ring-border ring-inset"
            >
              {sales ? 'rule' : 'step'} {n}
            </span>
          ))}
        </>
      )}
      {reason && (
        <>
          <span>Handed over</span>
          <span className="rounded-[5px] bg-warning/12 px-1.5 text-[11px] text-warning-foreground">{reason}</span>
        </>
      )}
    </div>
  )
}
