import { fillTemplate, MAX_MESSAGE_IMAGES, MAX_UPLOAD_BYTES, type REWRITE_MODE_IDS, UPLOAD_TYPES } from '@omni/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowUp, Clock, FileText, ImagePlus, Lock, MessageSquare, PenLine, X, Zap } from 'lucide-react'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cannedResponsesQuery, rewriteText, suggestReplyFor, uploadImage, usersQuery } from '@/lib/api'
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

type Draft = { id: string; preview: string; path?: string }

/** Photos attached to the message being written. Each uploads as soon as it is added. */
function useImageDrafts() {
  const [drafts, setDrafts] = useState<Draft[]>([])
  const live = useRef(drafts)
  live.current = drafts
  useEffect(
    () => () => {
      for (const d of live.current) URL.revokeObjectURL(d.preview)
    },
    [],
  )

  function add(files: File[]) {
    const room = MAX_MESSAGE_IMAGES - live.current.length
    if (files.length > room) toast.error(`Up to ${MAX_MESSAGE_IMAGES} photos per message`)
    for (const file of files.slice(0, Math.max(room, 0))) {
      if (!UPLOAD_TYPES.includes(file.type as (typeof UPLOAD_TYPES)[number])) {
        toast.error(`${file.name}: use a JPG, PNG, WebP or GIF image`)
        continue
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        toast.error(`${file.name} is over 5 MB`)
        continue
      }
      const draft: Draft = { id: crypto.randomUUID(), preview: URL.createObjectURL(file) }
      setDrafts((d) => [...d, draft])
      uploadImage(file)
        .then(({ path }) => setDrafts((d) => d.map((x) => (x.id === draft.id ? { ...x, path } : x))))
        .catch((err: Error) => {
          toast.error(`${file.name}: ${err.message}`)
          remove(draft.id)
        })
    }
  }

  function remove(id: string) {
    setDrafts((d) => {
      const gone = d.find((x) => x.id === id)
      if (gone) URL.revokeObjectURL(gone.preview)
      return d.filter((x) => x.id !== id)
    })
  }

  function clear() {
    for (const d of live.current) URL.revokeObjectURL(d.preview)
    setDrafts([])
  }

  return { drafts, add, remove, clear, uploading: drafts.some((d) => !d.path) }
}

const imagesIn = (list: DataTransferItemList | FileList | null | undefined) =>
  [...(list ?? [])]
    .map((item) => (item instanceof File ? item : item.kind === 'file' ? item.getAsFile() : null))
    .filter((f): f is File => Boolean(f?.type.startsWith('image/')))

export function Composer({
  contactName,
  aiOn,
  pending,
  error,
  onSend,
  onTemplate,
  windowClosed = false,
  channelLabel = 'WhatsApp',
  conversationId,
}: {
  contactName: string | null
  aiOn: boolean
  pending: boolean
  error?: string
  /** WhatsApp chats: opens the template picker. */
  onTemplate?: () => void
  /** Past the 24-hour window, only templates (and notes) can be sent. */
  windowClosed?: boolean
  /** Names the channel in the closed-window notice. */
  channelLabel?: string
  /** Enables the AI copilot (suggest a reply). */
  conversationId?: string
  onSend: (text: string, options: { private: boolean; mentions: string[]; images: string[] }) => Promise<unknown>
}) {
  const [mode, setMode] = useState<ComposerMode>('reply')
  const [text, setText] = useState('')
  const [token, setToken] = useState<ReturnType<typeof tokenAt>>(null)
  const [highlight, setHighlight] = useState(0)
  const mentioned = useRef(new Map<string, string>())
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const photos = useImageDrafts()
  const [dragging, setDragging] = useState(false)
  const { data: canned = [] } = useQuery(cannedResponsesQuery)
  const { data: users = [] } = useQuery(usersQuery)
  const note = mode === 'note'
  const name = contactName ?? 'the customer'
  const locked = windowClosed && !note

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
    const images = photos.drafts.flatMap((d) => (d.path ? [d.path] : []))
    if ((!body && images.length === 0) || pending || photos.uploading) return
    // Only people still @named in the final text count as mentioned.
    const mentions = note ? [...mentioned.current].filter(([, n]) => body.includes(`@${n}`)).map(([id]) => id) : []
    await onSend(body, { private: note, mentions, images })
    setText('')
    photos.clear()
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
    <form
      onSubmit={submit}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        photos.add(imagesIn(e.dataTransfer.files))
      }}
      className="relative mx-auto w-full max-w-3xl shrink-0 px-4 pb-4"
    >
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
          'relative rounded-lg border shadow-xs transition-colors focus-within:ring-3',
          note
            ? 'border-warning/40 bg-warning/6 focus-within:border-warning/60 focus-within:ring-warning/15'
            : 'bg-background focus-within:border-ring focus-within:ring-ring/20',
          dragging && 'border-ring ring-3 ring-ring/20',
        )}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-lg bg-background/90 text-sm font-medium text-muted-foreground">
            <ImagePlus className="size-4" />
            Drop photos to attach
          </div>
        )}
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
        {locked ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-3 pt-2.5 pb-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Clock className="size-4" />
            </span>
            <p className="min-w-0 flex-[1_1_240px] text-[13px] text-muted-foreground">
              <span className="font-medium text-foreground">The 24-hour reply window has closed.</span>{' '}
              {onTemplate
                ? `WhatsApp only delivers approved templates until ${name} writes again.`
                : `${channelLabel} only allows replies within 24 hours of the customer’s last message. You can reply when ${name} writes again.`}
            </p>
            {onTemplate && (
              <Button type="button" size="sm" onClick={onTemplate}>
                <FileText data-icon="inline-start" />
                Send a template
              </Button>
            )}
          </div>
        ) : (
          <>
            {photos.drafts.length > 0 && (
              <ul aria-label="Attached photos" className="flex flex-wrap gap-2 px-3 pt-2.5">
                {photos.drafts.map((d, i) => (
                  <li key={d.id} className="group relative size-16 overflow-hidden rounded-md border bg-muted">
                    <img src={d.preview} alt={`Attachment ${i + 1}`} className="size-full object-cover" />
                    {!d.path && (
                      <span className="absolute inset-0 flex items-center justify-center bg-background/60">
                        <Spinner className="size-4" />
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove photo ${i + 1}`}
                      onClick={() => photos.remove(d.id)}
                      className="absolute end-1 top-1 flex size-5 items-center justify-center rounded-full bg-foreground/75 text-background opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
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
              onPaste={(e) => {
                const pasted = imagesIn(e.clipboardData.items)
                if (pasted.length === 0) return
                e.preventDefault()
                photos.add(pasted)
              }}
              className="field-sizing-content block max-h-48 min-h-11 w-full resize-none bg-transparent px-3 pt-2 pb-1 text-sm outline-none placeholder:text-faint-foreground"
            />
          </>
        )}
        <div className={cn('flex items-center gap-1 px-2 pb-2', locked && 'hidden')}>
          <input
            ref={fileInput}
            type="file"
            accept={UPLOAD_TYPES.join(',')}
            multiple
            hidden
            onChange={(e) => {
              photos.add([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Attach photos"
                disabled={photos.drafts.length >= MAX_MESSAGE_IMAGES}
                onClick={() => fileInput.current?.click()}
                className="shrink-0 text-muted-foreground"
              >
                <ImagePlus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Attach photos · or paste and drop them here</TooltipContent>
          </Tooltip>
          {!note && (
            <CopilotMenu
              conversationId={conversationId}
              text={text}
              onText={(next) => {
                setText(next)
                input.current?.focus()
              }}
            />
          )}
          {onTemplate && !note && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Send a template"
                  onClick={onTemplate}
                  className="shrink-0 text-muted-foreground"
                >
                  <FileText />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Send a WhatsApp template</TooltipContent>
            </Tooltip>
          )}
          <span className="truncate ps-1 text-xs text-faint-foreground">
            {note
              ? 'Only your team sees notes. The customer and the AI never do.'
              : aiOn
                ? 'The sales agent keeps replying until you hand the chat to someone.'
                : 'Enter to send · Shift+Enter for a new line'}
          </span>
          <Button
            type="submit"
            size="icon-sm"
            className={cn('ms-auto shrink-0 rounded-full', note && 'bg-warning text-white hover:bg-warning/90')}
            disabled={pending || photos.uploading || (!text.trim() && photos.drafts.length === 0)}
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

const REWRITES: { mode: (typeof REWRITE_MODE_IDS)[number]; label: string }[] = [
  { mode: 'improve', label: 'Fix spelling and grammar' },
  { mode: 'friendlier', label: 'Make it friendlier' },
  { mode: 'shorter', label: 'Make it shorter' },
  { mode: 'formal', label: 'Make it more formal' },
  { mode: 'english', label: 'Translate to English' },
  { mode: 'nepali', label: 'Translate to Nepali' },
  { mode: 'romanNepali', label: 'Write in Roman Nepali' },
]

/** AI help while writing: draft the next reply, or rewrite what is typed. The teammate always sends it. */
function CopilotMenu({
  conversationId,
  text,
  onText,
}: {
  conversationId?: string
  text: string
  onText: (text: string) => void
}) {
  const suggest = useMutation({
    mutationFn: () => suggestReplyFor(conversationId ?? ''),
    onSuccess: (r) => (r.text ? onText(r.text) : toast('Nothing to suggest yet')),
    onError: (err) => toast.error(err.message),
  })
  const rewrite = useMutation({
    mutationFn: (mode: (typeof REWRITE_MODE_IDS)[number]) => rewriteText(text, mode),
    onSuccess: (r) => onText(r.text),
    onError: (err) => toast.error(err.message),
  })
  const busy = suggest.isPending || rewrite.isPending
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="AI help"
              disabled={busy}
              className="shrink-0 text-muted-foreground"
            >
              {busy ? <Spinner /> : <PenLine />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>AI help: suggest a reply or rewrite yours</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" side="top" className="w-56">
        {conversationId && (
          <>
            <DropdownMenuItem onClick={() => suggest.mutate()}>
              <PenLine />
              Suggest a reply
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {text.trim() ? 'Rewrite your message' : 'Type a message to rewrite it'}
        </DropdownMenuLabel>
        {REWRITES.map((r) => (
          <DropdownMenuItem key={r.mode} disabled={!text.trim()} onClick={() => rewrite.mutate(r.mode)}>
            {r.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
