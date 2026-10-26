import type { PlaygroundTurn } from '@omni/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { ArrowUp, RotateCcw, Sparkles } from 'lucide-react'
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { askAssistant } from '@/lib/api'
import { cn } from '@/lib/utils'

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

/** "Ask your shop": questions about chats, orders, sales and stock, and confirmed changes, from anywhere. */
export function AssistantSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [turns, setTurns] = useState<(PlaygroundTurn & { error?: boolean })[]>([])
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)

  const ask = useMutation({
    mutationFn: (history: (PlaygroundTurn & { error?: boolean })[]) =>
      askAssistant(history.filter((t) => !t.error).map(({ role, content }) => ({ role, content }))),
    onSuccess: (reply) => {
      setTurns((t) => [...t, { role: 'assistant', content: reply.text || '(no answer)' }])
      // A confirmed change may have touched orders, stock or chats on screen.
      if (reply.tools.some((name) => /update|set|message/i.test(name))) void queryClient.invalidateQueries()
    },
    onError: (err) => setTurns((t) => [...t, { role: 'assistant', content: err.message, error: true }]),
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a turn is added or thinking starts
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

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 text-[13px]">
          {turns.length === 0 && (
            <div className="m-auto flex max-w-72 flex-col items-center gap-3 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl bg-ai-soft text-ai">
                <Sparkles className="size-5" />
              </span>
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
            <div key={i} className={cn('flex', turn.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div
                className={cn(
                  'max-w-[88%] rounded-2xl px-3.5 py-2 leading-relaxed',
                  turn.role === 'user' && 'rounded-br-md bg-primary text-primary-foreground',
                  turn.role === 'assistant' && !turn.error && 'rounded-bl-md bg-muted text-foreground',
                  turn.error && 'rounded-bl-md border border-destructive/30 bg-destructive/5 text-destructive',
                )}
              >
                {turn.role === 'assistant' && !turn.error ? <Rich text={turn.content} onLink={go} /> : turn.content}
              </div>
            </div>
          ))}
          {ask.isPending && (
            <div className="flex w-fit items-center gap-1 rounded-2xl rounded-bl-md bg-muted px-3.5 py-3" role="status">
              <span className="sr-only">Thinking</span>
              {[0, 150, 300].map((d) => (
                <span
                  key={d}
                  style={{ animationDelay: `${d}ms` }}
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
            aria-label="Ask about your shop"
            rows={1}
            placeholder="Ask anything about your shop…"
            value={text}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-32 min-h-10 resize-none"
          />
          <Button type="submit" size="icon" aria-label="Ask" disabled={!text.trim() || ask.isPending}>
            <ArrowUp />
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}
