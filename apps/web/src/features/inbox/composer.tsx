import {
  FILE_EXTENSIONS,
  fillTemplate,
  MAX_FILE_BYTES,
  MAX_MESSAGE_IMAGES,
  MAX_UPLOAD_BYTES,
  type REWRITE_MODE_IDS,
  UPLOAD_TYPES,
} from '@harbor/shared'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSelector } from '@tanstack/react-store'
import {
  ArrowUp,
  Bot,
  Clock,
  FileText,
  Lock,
  MessageSquare,
  Paperclip,
  PenLine,
  SquareMousePointer,
  X,
  Zap,
} from 'lucide-react'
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
import { cannedResponsesQuery, rewriteText, suggestReplyFor, uploadFile, uploadImage, usersQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContactAvatar } from './channel'
import { composerDraft } from './composer-draft'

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

/** A photo (shown as a thumbnail) or a document, audio or video (shown by name) attached to the reply. */
type Draft = { id: string; name: string; kind: 'image' | 'file'; preview?: string; path?: string }

const FILE_ACCEPT = [...UPLOAD_TYPES, ...FILE_EXTENSIONS.map((e) => `.${e}`)].join(',')
const isPhoto = (file: File) => UPLOAD_TYPES.includes(file.type as (typeof UPLOAD_TYPES)[number])
const isSendableFile = (file: File) =>
  FILE_EXTENSIONS.includes(file.name.split('.').pop()?.toLowerCase() as (typeof FILE_EXTENSIONS)[number])

/** Photos and files attached to the message being written. Each uploads as soon as it is added. */
function useAttachmentDrafts() {
  const [drafts, setDrafts] = useState<Draft[]>([])
  const live = useRef(drafts)
  live.current = drafts
  useEffect(
    () => () => {
      for (const d of live.current) if (d.preview) URL.revokeObjectURL(d.preview)
    },
    [],
  )

  function add(files: File[]) {
    const room = MAX_MESSAGE_IMAGES - live.current.length
    if (files.length > room) toast.error(`Up to ${MAX_MESSAGE_IMAGES} files per message`)
    for (const file of files.slice(0, Math.max(room, 0))) {
      const photo = isPhoto(file)
      if (!photo && !isSendableFile(file)) {
        toast.error(`${file.name}: send a photo, PDF, Word, Excel, CSV, audio or video file`)
        continue
      }
      if (file.size > (photo ? MAX_UPLOAD_BYTES : MAX_FILE_BYTES)) {
        toast.error(`${file.name} is over ${photo ? '5' : '16'} MB`)
        continue
      }
      const draft: Draft = {
        id: crypto.randomUUID(),
        name: file.name,
        kind: photo ? 'image' : 'file',
        preview: photo ? URL.createObjectURL(file) : undefined,
      }
      setDrafts((d) => [...d, draft])
      ;(photo ? uploadImage(file) : uploadFile(file))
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
      if (gone?.preview) URL.revokeObjectURL(gone.preview)
      return d.filter((x) => x.id !== id)
    })
  }

  function clear() {
    for (const d of live.current) if (d.preview) URL.revokeObjectURL(d.preview)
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
  error,
  onSend,
  onTemplate,
  onArtifact,
  windowClosed = false,
  channelLabel = 'WhatsApp',
  conversationId,
}: {
  contactName: string | null
  aiOn: boolean
  /** Why the last message didn't go; its text is back in the box. */
  error?: string
  /** WhatsApp chats: opens the template picker. */
  onTemplate?: () => void
  /** Chats that can show artifact cards: opens "Send a card". */
  onArtifact?: () => void
  /** Past the 24-hour window, only templates (and notes) can be sent. */
  windowClosed?: boolean
  /** Names the channel in the closed-window notice. */
  channelLabel?: string
  /** Enables the AI copilot (suggest a reply). */
  conversationId?: string
  onSend: (
    text: string,
    options: {
      private: boolean
      forAi: boolean
      mentions: string[]
      images: string[]
      files: { path: string; name: string }[]
    },
  ) => Promise<unknown>
}) {
  const [mode, setMode] = useState<ComposerMode>('reply')
  const [forAi, setForAi] = useState(false)
  const [text, setText] = useState('')
  // A draft written elsewhere on the screen (Remind in the customer panel) replaces what's typed, once.
  const handed = useSelector(composerDraft, (s) => s.pending)
  const [tookDraft, setTookDraft] = useState(handed?.at ?? 0)
  if (handed && handed.conversationId === conversationId && handed.at !== tookDraft) {
    setTookDraft(handed.at)
    setText(handed.text)
  }
  const [token, setToken] = useState<ReturnType<typeof tokenAt>>(null)
  const [highlight, setHighlight] = useState(0)
  const mentioned = useRef(new Map<string, string>())
  const input = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const photos = useAttachmentDrafts()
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
    const images = photos.drafts.flatMap((d) => (d.kind === 'image' && d.path ? [d.path] : []))
    const files = photos.drafts.flatMap((d) => (d.kind === 'file' && d.path ? [{ path: d.path, name: d.name }] : []))
    if ((!body && images.length === 0 && files.length === 0) || photos.uploading) return
    // Only people still @named in the final text count as mentioned.
    const mentions = note ? [...mentioned.current].filter(([, n]) => body.includes(`@${n}`)).map(([id]) => id) : []
    // The message shows in the chat at once, so the box empties for the next one; if it doesn't go, the text comes
    // back (unless something new was typed meanwhile).
    setText('')
    setForAi(false)
    mentioned.current.clear()
    try {
      await onSend(body, { private: note, forAi: note && forAi, mentions, images, files })
      photos.clear()
    } catch {
      setText((now) => now || body)
    }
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
        photos.add([...e.dataTransfer.files])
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
            <Paperclip className="size-4" />
            Drop files to attach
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
          {note && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-pressed={forAi}
                  onClick={() => {
                    setForAi(!forAi)
                    input.current?.focus()
                  }}
                  className={cn(
                    'ms-auto flex h-6 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:text-foreground',
                    forAi && 'bg-warning/15 text-warning hover:text-warning',
                  )}
                >
                  <Bot className="size-3" />
                  AI follows it
                </button>
              </TooltipTrigger>
              <TooltipContent>The AI follows this note in this customer's chats</TooltipContent>
            </Tooltip>
          )}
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
              <ul aria-label="Attached files" className="flex flex-wrap gap-2 px-3 pt-2.5">
                {photos.drafts.map((d, i) => (
                  <li
                    key={d.id}
                    className={cn(
                      'group relative h-16 overflow-hidden rounded-md border bg-muted',
                      d.kind === 'image' ? 'w-16' : 'flex w-44 items-center gap-2 px-2.5',
                    )}
                  >
                    {d.kind === 'image' ? (
                      <img src={d.preview} alt={`Attachment ${i + 1}`} className="size-full object-cover" />
                    ) : (
                      <>
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                        <span className="line-clamp-2 min-w-0 text-xs break-all text-foreground">{d.name}</span>
                      </>
                    )}
                    {!d.path && (
                      <span className="absolute inset-0 flex items-center justify-center bg-background/60">
                        <Spinner className="size-4" />
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${d.name}`}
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
              dir="auto"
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
            accept={FILE_ACCEPT}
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
                aria-label="Attach files"
                disabled={photos.drafts.length >= MAX_MESSAGE_IMAGES}
                onClick={() => fileInput.current?.click()}
                className="shrink-0 text-muted-foreground"
              >
                <Paperclip />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Attach photos, PDFs, audio or video · or drop them here</TooltipContent>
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
          {onArtifact && !note && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Send a card"
                  onClick={onArtifact}
                  className="shrink-0 text-muted-foreground"
                >
                  <SquareMousePointer />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Send a card the customer taps through</TooltipContent>
            </Tooltip>
          )}
          <span className="min-w-0 ps-1 text-xs text-faint-foreground max-md:line-clamp-2 md:truncate">
            {note
              ? forAi
                ? 'Your team and the AI see this note. The customer never does.'
                : 'Only your team sees notes. The customer and the AI never do.'
              : aiOn
                ? 'The shop assistant keeps replying until you hand the chat to someone.'
                : 'Enter to send · Shift+Enter for a new line'}
          </span>
          <Button
            type="submit"
            size="icon-sm"
            className={cn('ms-auto shrink-0 rounded-full', note && 'bg-warning text-white hover:bg-warning/90')}
            disabled={photos.uploading || (!text.trim() && photos.drafts.length === 0)}
            aria-label={note ? 'Add note' : 'Send'}
          >
            <ArrowUp />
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
  { mode: 'customer', label: 'Write it the way the customer writes' },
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
    mutationFn: (mode: (typeof REWRITE_MODE_IDS)[number]) => rewriteText(text, mode, conversationId),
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
