import { fillTemplate } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { ArrowUp, Lock, MessageSquare, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cannedResponsesQuery, usersQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContactAvatar } from './channel'

export type ComposerMode = 'reply' | 'note'

type Suggestion =
  | { kind: 'canned'; id: string; title: string; detail: string; insert: string }
  | { kind: 'user'; id: string; title: string; detail: string; insert: string }

/** A "/word" or "@word" being typed right before the caret. */
function tokenAt(text: string, caret: number) {
  const match = /(?:^|\s)([/@])([^\s/@]*)$/.exec(text.slice(0, caret))
  if (!match?.[1]) return null
  return {
    trigger: match[1] as '/' | '@',
    query: (match[2] ?? '').toLowerCase(),
    start: caret - (match[2] ?? '').length - 1,
  }
}

export function Composer({
  contactName,
  aiOn,
  pending,
  error,
  onSend,
}: {
  contactName: string | null
  aiOn: boolean
  pending: boolean
  error?: string
  onSend: (text: string, options: { private: boolean; mentions: string[] }) => Promise<unknown>
}) {
  const [mode, setMode] = useState<ComposerMode>('reply')
  const [text, setText] = useState('')
  const [token, setToken] = useState<ReturnType<typeof tokenAt>>(null)
  const [highlight, setHighlight] = useState(0)
  const mentioned = useRef(new Map<string, string>())
  const input = useRef<HTMLTextAreaElement>(null)
  const { data: canned = [] } = useQuery(cannedResponsesQuery)
  const { data: users = [] } = useQuery(usersQuery)
  const note = mode === 'note'
  const name = contactName ?? 'the customer'

  const suggestions: Suggestion[] = !token
    ? []
    : token.trigger === '/'
      ? canned
          .filter((c) => c.shortcut.includes(token.query) || c.content.toLowerCase().includes(token.query))
          .slice(0, 6)
          .map((c) => ({
            kind: 'canned',
            id: c.id,
            title: `/${c.shortcut}`,
            detail: c.content,
            insert: fillTemplate(c.content, { name: contactName }),
          }))
      : note
        ? users
            .filter((u) => u.name.toLowerCase().includes(token.query) || u.email.toLowerCase().includes(token.query))
            .slice(0, 6)
            .map((u) => ({ kind: 'user', id: u.id, title: u.name, detail: u.email, insert: `@${u.name} ` }))
        : []
  const open = suggestions.length > 0

  function update(value: string, caret: number) {
    setText(value)
    setToken(tokenAt(value, caret))
    setHighlight(0)
  }

  function choose(s: Suggestion) {
    if (!token) return
    const caret = input.current?.selectionStart ?? text.length
    const next = text.slice(0, token.start) + s.insert + text.slice(caret)
    if (s.kind === 'user') mentioned.current.set(s.id, s.title)
    setText(next)
    setToken(null)
    const position = token.start + s.insert.length
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(position, position)
    })
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    const body = text.trim()
    if (!body || pending) return
    // Only people still @named in the final text count as mentioned.
    const mentions = note ? [...mentioned.current].filter(([, n]) => body.includes(`@${n}`)).map(([id]) => id) : []
    await onSend(body, { private: note, mentions })
    setText('')
    mentioned.current.clear()
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlight((h) => (h + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        const pick = suggestions[highlight]
        if (pick) choose(pick)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setToken(null)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }

  return (
    <form onSubmit={submit} className="relative mx-auto w-full max-w-3xl shrink-0 px-4 pb-4">
      {open && (
        <div
          role="listbox"
          aria-label={token?.trigger === '/' ? 'Saved replies' : 'Teammates'}
          className="absolute inset-x-4 bottom-full z-10 mb-1.5 overflow-hidden rounded-lg border bg-popover p-1 shadow-lg"
        >
          {suggestions.map((s, i) => (
            <button
              key={s.id}
              type="button"
              role="option"
              aria-selected={i === highlight}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
              onMouseEnter={() => setHighlight(i)}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start text-[13px]',
                i === highlight && 'bg-accent',
              )}
            >
              {s.kind === 'user' ? (
                <ContactAvatar name={s.title} size="sm" />
              ) : (
                <Zap className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="shrink-0 font-medium">{s.title}</span>
              <span className="truncate text-muted-foreground">{s.detail}</span>
            </button>
          ))}
        </div>
      )}

      <div
        className={cn(
          'rounded-lg border shadow-xs transition-colors focus-within:ring-3',
          note
            ? 'border-warning/40 bg-warning/6 focus-within:border-warning/60 focus-within:ring-warning/15'
            : 'bg-background focus-within:border-ring focus-within:ring-ring/20',
        )}
      >
        <div className="flex items-center gap-1 px-2 pt-2" role="tablist" aria-label="Message type">
          {(
            [
              { value: 'reply', label: 'Reply', icon: MessageSquare },
              { value: 'note', label: 'Note', icon: Lock },
            ] as const
          ).map((m) => (
            <button
              key={m.value}
              type="button"
              role="tab"
              aria-selected={mode === m.value}
              onClick={() => {
                setMode(m.value)
                input.current?.focus()
              }}
              className={cn(
                'flex h-6 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:text-foreground',
                mode === m.value && (m.value === 'note' ? 'bg-warning/15 text-warning' : 'bg-accent text-foreground'),
              )}
            >
              <m.icon className="size-3" />
              {m.label}
            </button>
          ))}
        </div>
        <textarea
          ref={input}
          aria-label={note ? 'Private note for your team' : `Reply to ${name}`}
          placeholder={
            note ? 'Note for your team. Type @ to mention someone.' : `Reply to ${name}. Type / for saved replies.`
          }
          value={text}
          rows={1}
          onChange={(e) => update(e.target.value, e.target.selectionStart)}
          onKeyDown={onKeyDown}
          onClick={(e) => setToken(tokenAt(text, e.currentTarget.selectionStart))}
          onBlur={() => setToken(null)}
          className="field-sizing-content block max-h-48 min-h-11 w-full resize-none bg-transparent px-3 pt-2 pb-1 text-sm outline-none placeholder:text-faint-foreground"
        />
        <div className="flex items-center gap-2 px-2 pb-2">
          <span className="truncate ps-1 text-xs text-faint-foreground">
            {note
              ? 'Only your team sees notes. The customer and the AI never do.'
              : aiOn
                ? 'The AI keeps replying until you take over.'
                : 'Enter to send · Shift+Enter for a new line'}
          </span>
          <Button
            type="submit"
            size="icon-sm"
            className={cn('ms-auto shrink-0 rounded-full', note && 'bg-warning text-white hover:bg-warning/90')}
            disabled={pending || !text.trim()}
            aria-label={note ? 'Add note' : 'Send'}
          >
            {pending ? <Spinner /> : <ArrowUp />}
          </Button>
        </div>
      </div>
      {error && <p className="mt-1.5 text-xs text-destructive">Not sent: {error}</p>}
    </form>
  )
}
