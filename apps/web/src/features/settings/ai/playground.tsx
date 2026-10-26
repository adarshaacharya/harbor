import type { PlaygroundReply, PlaygroundTurn } from '@omni/shared'
import { useMutation } from '@tanstack/react-query'
import { ArrowUp, RotateCcw, Sparkles, Wrench } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { tryAssistant } from '@/lib/api'
import { cn } from '@/lib/utils'

type Turn = PlaygroundTurn & { photos?: string[]; steps?: PlaygroundReply['steps']; error?: boolean }

const STARTERS = ['Do you have this in XL?', 'How much is delivery to Pokhara?', 'What is your return policy?']

/**
 * A chat with the assistant using the saved settings, knowledge and catalogue. Tools that would change
 * anything (orders, labels, handover) only say what they would have done.
 */
export function Playground({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever a turn is added or the AI starts thinking
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [turns.length, ask.isPending])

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

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 text-[13px]">
          {turns.length === 0 && (
            <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Sparkles className="size-5" />
              </span>
              <p className="text-muted-foreground">Ask what your customers usually ask.</p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="rounded-full border px-3 py-1.5 text-xs transition-colors hover:bg-accent"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((turn, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only
            <div key={i} className={cn('flex flex-col gap-1.5', turn.role === 'user' ? 'items-end' : 'items-start')}>
              {turn.steps && turn.steps.length > 0 && (
                <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {turn.steps.map((step, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: steps keep their order
                    <li key={j} className="flex items-start gap-1.5">
                      <Wrench className="mt-0.5 size-3 shrink-0" />
                      {step.summary}
                    </li>
                  ))}
                </ul>
              )}
              {turn.photos && turn.photos.length > 0 && (
                <div className="flex gap-1.5">
                  {turn.photos.map((src) => (
                    <img key={src} src={src} alt="" className="size-20 rounded-lg border object-cover" />
                  ))}
                </div>
              )}
              <p
                className={cn(
                  'max-w-[85%] rounded-2xl px-3.5 py-2 whitespace-pre-wrap',
                  turn.role === 'user' && 'rounded-br-md bg-primary text-primary-foreground',
                  turn.role === 'assistant' && !turn.error && 'rounded-bl-md bg-muted text-foreground',
                  turn.error && 'rounded-bl-md border border-destructive/30 bg-destructive/5 text-destructive',
                )}
              >
                {turn.content}
              </p>
            </div>
          ))}

          {ask.isPending && (
            <div className="flex w-fit items-center gap-1 rounded-2xl rounded-bl-md bg-muted px-3.5 py-3" role="status">
              <span className="sr-only">The assistant is writing</span>
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  style={{ animationDelay: `${delay}ms` }}
                  className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60"
                />
              ))}
            </div>
          )}
          <div ref={end} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            send()
          }}
          className="flex items-end gap-2 border-t p-3"
        >
          <Textarea
            aria-label="Message as a customer"
            rows={1}
            placeholder="Message as a customer…"
            value={text}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-32 min-h-10 resize-none"
          />
          <Button type="submit" size="icon" aria-label="Send" disabled={!text.trim() || ask.isPending}>
            <ArrowUp />
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}
