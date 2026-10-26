import type { PlaygroundReply, PlaygroundTurn } from '@omni/shared'
import { useMutation } from '@tanstack/react-query'
import { ArrowUp, LoaderCircle, RotateCcw, Sparkles, Wrench } from 'lucide-react'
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
import { tryAssistant } from '@/lib/api'

type Turn = PlaygroundTurn & { photos?: string[]; steps?: PlaygroundReply['steps']; error?: boolean }

const STARTERS = ['Do you have this in XL?', 'How much is delivery to Pokhara?', 'What is your return policy?']

/**
 * A chat with the assistant using the saved settings, knowledge and catalogue. Tools that would change
 * anything (orders, labels, handover) only say what they would have done.
 */
export function Playground({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')

  const ask = useMutation({
    mutationFn: (history: Turn[]) =>
      tryAssistant(history.filter((t) => !t.error).map(({ role, content }) => ({ role, content }))),
    onSuccess: (reply) =>
      setTurns((t) => [
        ...t,
        {
          role: 'assistant',
          content: reply.text || '(no reply)',
          photos: reply.photos,
          steps: reply.steps,
        },
      ]),
    onError: (err) => setTurns((t) => [...t, { role: 'assistant', content: err.message, error: true }]),
  })

  function send(message = text) {
    const content = message.trim()
    if (!content || ask.isPending) return
    const next = [...turns, { role: 'user' as const, content }]
    setTurns(next)
    setText('')
    ask.mutate(next)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3.5">
          <div className="flex items-center gap-2 pe-8">
            <SheetTitle className="flex-1">Try your assistant</SheetTitle>
            {turns.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setTurns([])} disabled={ask.isPending}>
                <RotateCcw />
                Start over
              </Button>
            )}
          </div>
          <SheetDescription>
            Write as a customer. It uses your saved settings, knowledge and products. Nothing is sent or saved.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1">
          <MessageScrollerProvider autoScroll>
            <MessageScroller>
              <MessageScrollerViewport>
                <MessageScrollerContent aria-busy={ask.isPending} className="gap-5 px-4 py-4 text-[13px]">
                  {turns.length === 0 && (
                    <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
                      <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Sparkles className="size-5" />
                      </span>
                      <p className="text-muted-foreground">Ask what your customers usually ask.</p>
                    </div>
                  )}
                  {turns.map((turn, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
                    <MessageScrollerItem key={i} messageId={String(i)} scrollAnchor={turn.role === 'user'}>
                      <Message align={turn.role === 'user' ? 'end' : 'start'}>
                        <MessageContent className="gap-2">
                          {turn.steps && turn.steps.length > 0 && (
                            <Trace>
                              {turn.steps.map((step, j) => (
                                // biome-ignore lint/suspicious/noArrayIndexKey: steps keep their order
                                <TraceLine key={j}>
                                  <TraceIcon>
                                    <Wrench />
                                  </TraceIcon>
                                  <TraceTitle className="whitespace-normal">{step.summary}</TraceTitle>
                                </TraceLine>
                              ))}
                            </Trace>
                          )}
                          {turn.photos && turn.photos.length > 0 && (
                            <div className="flex gap-1.5">
                              {turn.photos.map((src) => (
                                <img key={src} src={src} alt="" className="size-20 rounded-lg border object-cover" />
                              ))}
                            </div>
                          )}
                          <Bubble
                            align={turn.role === 'user' ? 'end' : 'start'}
                            variant={turn.error ? 'destructive' : turn.role === 'user' ? 'default' : 'muted'}
                          >
                            <BubbleContent className="whitespace-pre-wrap">{turn.content}</BubbleContent>
                          </Bubble>
                        </MessageContent>
                      </Message>
                    </MessageScrollerItem>
                  ))}
                  {ask.isPending && (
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
                <InputGroupButton
                  type="submit"
                  size="icon-sm"
                  variant="default"
                  className="ms-auto rounded-full"
                  aria-label="Send"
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
