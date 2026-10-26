import type { KnowledgeSource } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import {
  BookOpen,
  FileText,
  FileUp,
  Globe,
  MoreHorizontal,
  Pencil,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ViewTabs } from '@/components/data/view-tabs'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import {
  addKnowledgeFile,
  addKnowledgeText,
  addKnowledgeUrl,
  deleteKnowledge,
  knowledgeQuery,
  knowledgeSourceQuery,
  refreshKnowledge,
  updateKnowledge,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { ContentSection } from '../components/content-section'

/** Matches the server: up to this much, every reply reads all of it; past it the assistant searches. */
const INLINE_CHARS = 8_000

const STARTERS = [
  { title: 'Delivery', hint: 'Where you deliver, how long it takes and what it costs.' },
  {
    title: 'Returns and exchanges',
    hint: 'How many days customers have, what condition items must be in, how refunds work.',
  },
  { title: 'Payment', hint: 'Which payment methods you accept and when payment is due.' },
  {
    title: 'Size guide',
    hint: 'Measurements for each size (chest, length, waist) and whether the fit runs small or large.',
  },
]

const kindIcon = { text: FileText, url: Globe, file: FileUp } as const

type AddMode = 'text' | 'url' | 'file'

export function SettingsKnowledge() {
  const { data: sources = [], isPending } = useQuery(knowledgeQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const [adding, setAdding] = useState<{ mode: AddMode; title?: string; hint?: string } | null>(null)
  const [editing, setEditing] = useState<KnowledgeSource | null>(null)
  const total = sources.filter((s) => s.enabled).reduce((n, s) => n + s.chars, 0)

  return (
    <ContentSection
      title="Knowledge"
      desc="FAQs, policies and pages your assistant answers from. One topic per entry works best."
      action={
        canEdit && (
          <Button onClick={() => setAdding({ mode: 'text' })} className="max-md:h-10">
            <Plus data-icon="inline-start" />
            Add knowledge
          </Button>
        )
      }
    >
      {isPending && <Skeleton className="h-40 w-full" />}

      {!isPending && sources.length === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted">
            <BookOpen className="size-5" />
          </span>
          <div className="flex max-w-96 flex-col gap-1">
            <span className="font-semibold text-foreground">Teach your assistant how your shop works</span>
            <span className="text-muted-foreground">
              Start with what customers ask most. Without this, the assistant hands those questions to your team.
            </span>
          </div>
          {canEdit && (
            <div className="flex flex-wrap justify-center gap-1.5">
              {STARTERS.map((s) => (
                <Button key={s.title} variant="outline" size="sm" onClick={() => setAdding({ mode: 'text', ...s })}>
                  <PenLine />
                  {s.title}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {sources.length > 0 && (
        <>
          <ul className="divide-y overflow-hidden rounded-xl border">
            {sources.map((source) => (
              <SourceRow key={source.id} source={source} canEdit={canEdit} onEdit={() => setEditing(source)} />
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {total.toLocaleString()} characters in use.{' '}
            {total <= INLINE_CHARS
              ? 'Short enough that the assistant reads all of it before every reply.'
              : 'The assistant searches it for the parts that match each question.'}
          </p>
        </>
      )}

      <Dialog open={adding !== null} onOpenChange={(open) => !open && setAdding(null)}>
        <DialogContent className="sm:max-w-xl">
          {adding && <AddForm key={adding.title ?? adding.mode} initial={adding} onDone={() => setAdding(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          {editing && <EditForm source={editing} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </ContentSection>
  )
}

function describe(source: KnowledgeSource) {
  const where =
    source.kind === 'url' && source.url
      ? new URL(source.url).hostname.replace(/^www\./, '')
      : source.kind === 'file'
        ? (source.fileName ?? 'File')
        : 'Written'
  return `${where} · ${source.chars.toLocaleString()} characters · updated ${formatDistanceToNow(new Date(source.updatedAt), { addSuffix: true })}`
}

function SourceRow({ source, canEdit, onEdit }: { source: KnowledgeSource; canEdit: boolean; onEdit: () => void }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const Icon = kindIcon[source.kind]
  const refetch = () => void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateKnowledge(source.id, { enabled }),
    onSuccess: refetch,
    onError: (err) => toast.error(err.message),
  })
  const refresh = useMutation({
    mutationFn: () => refreshKnowledge(source.id),
    onSuccess: () => {
      toast.success('Page fetched again')
      refetch()
    },
    onError: (err) => {
      toast.error(err.message)
      refetch()
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteKnowledge(source.id),
    onSuccess: () => {
      toast.success(`Deleted ${source.title}`)
      refetch()
    },
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : source.enabled

  return (
    <li className={cn('flex items-center gap-3 px-4 py-3', !enabled && 'bg-muted/40')}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-col text-start" disabled={!canEdit}>
        <span className={cn('truncate font-medium', enabled ? 'text-foreground' : 'text-muted-foreground')}>
          {source.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">{describe(source)}</span>
        {source.error && <span className="truncate text-xs text-destructive">{source.error}</span>}
      </button>
      <Switch
        aria-label={`Use ${source.title}`}
        checked={enabled}
        disabled={!canEdit || toggle.isPending}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
      {canEdit && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Actions for ${source.title}`}
                className="size-7 text-muted-foreground"
              >
                {refresh.isPending ? <Spinner /> : <MoreHorizontal />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil />
                Edit
              </DropdownMenuItem>
              {source.kind === 'url' && (
                <DropdownMenuItem onClick={() => refresh.mutate()}>
                  <RefreshCw />
                  Fetch again
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <AlertDialog open={confirming} onOpenChange={setConfirming}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete “{source.title}”?</AlertDialogTitle>
                <AlertDialogDescription>The assistant stops answering from it straight away.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: 'destructive' })}
                  onClick={() => remove.mutate()}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </li>
  )
}

function AddForm({
  initial,
  onDone,
}: {
  initial: { mode: AddMode; title?: string; hint?: string }
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<AddMode>(initial.mode)
  const [title, setTitle] = useState(initial.title ?? '')
  const [content, setContent] = useState('')
  const [url, setUrl] = useState('')
  const [file, setFile] = useState<File | null>(null)

  const add = useMutation({
    mutationFn: () => {
      if (mode === 'url') return addKnowledgeUrl(url.trim())
      if (mode === 'file' && file) return addKnowledgeFile(file)
      return addKnowledgeText({ title: title.trim(), content: content.trim() })
    },
    onSuccess: (source) => {
      toast.success(`Added ${source.title} (${source.chars.toLocaleString()} characters)`)
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
      onDone()
    },
  })
  const ready =
    mode === 'text' ? title.trim() && content.trim() : mode === 'url' ? /^https?:\/\/\S+\.\S+/.test(url.trim()) : file

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        add.mutate()
      }}
      className="flex flex-col gap-5"
    >
      <DialogHeader>
        <DialogTitle>Add knowledge</DialogTitle>
        <DialogDescription>Write an answer, import a page from your website, or upload a document.</DialogDescription>
      </DialogHeader>
      <ViewTabs
        label="Source"
        value={mode}
        onChange={(m) => {
          setMode(m)
          add.reset()
        }}
        tabs={[
          { value: 'text', label: 'Write' },
          { value: 'url', label: 'Web page' },
          { value: 'file', label: 'File' },
        ]}
        className="self-start"
      />

      {mode === 'text' && (
        <>
          <Field>
            <FieldLabel htmlFor="kb-title">Title</FieldLabel>
            <Input
              id="kb-title"
              maxLength={120}
              placeholder="Returns and exchanges"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="kb-content">Answer</FieldLabel>
            <Textarea
              id="kb-content"
              rows={9}
              className="max-h-[50vh] min-h-40"
              maxLength={50_000}
              placeholder={
                initial.hint ??
                'Exchanges within 7 days if unworn with tags. Sale items cannot be returned. Refunds are given as store credit.'
              }
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <FieldDescription>Write it the way you would explain it to a new shop assistant.</FieldDescription>
          </Field>
        </>
      )}

      {mode === 'url' && (
        <Field>
          <FieldLabel htmlFor="kb-url">Page address</FieldLabel>
          <Input
            id="kb-url"
            type="url"
            placeholder="https://yourshop.com/shipping"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <FieldDescription>
            One page at a time, such as your FAQ, shipping or returns page. Use “Fetch again” after you update it.
          </FieldDescription>
        </Field>
      )}

      {mode === 'file' && (
        <>
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center transition-colors hover:bg-accent"
          >
            <FileUp className="size-6 text-muted-foreground" />
            <span className="font-medium">{file ? file.name : 'Choose a file'}</span>
            <span className="text-xs text-muted-foreground">PDF, text, Markdown or CSV, up to 10 MB</span>
          </button>
          <input
            ref={fileInput}
            type="file"
            hidden
            accept=".pdf,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </>
      )}

      {add.error && <p className="text-destructive">{add.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || add.isPending}>
          {add.isPending && <Spinner data-icon="inline-start" />}
          {mode === 'url' ? 'Import page' : mode === 'file' ? 'Upload' : 'Add'}
        </Button>
      </DialogFooter>
    </form>
  )
}

function EditForm({ source, onDone }: { source: KnowledgeSource; onDone: () => void }) {
  const { data } = useQuery(knowledgeSourceQuery(source.id))
  if (!data) return <Skeleton className="h-80" />
  return <EditFields source={{ ...source, content: data.content }} onDone={onDone} />
}

function EditFields({ source, onDone }: { source: KnowledgeSource & { content: string }; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [title, setTitle] = useState(source.title)
  const [content, setContent] = useState(source.content)
  const save = useMutation({
    mutationFn: () =>
      updateKnowledge(source.id, {
        ...(title.trim() !== source.title && { title: title.trim() }),
        ...(content.trim() !== source.content && { content: content.trim() }),
      }),
    onSuccess: () => {
      toast.success('Saved')
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
      onDone()
    },
  })
  const dirty = title.trim() !== source.title || content.trim() !== source.content

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
      className="flex flex-col gap-5"
    >
      <DialogHeader>
        <DialogTitle>Edit knowledge</DialogTitle>
        <DialogDescription>
          {source.kind === 'text'
            ? 'Changes apply to the next reply.'
            : 'This is the text taken from the original. Trim anything the assistant should not use.'}
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="kb-edit-title">Title</FieldLabel>
        <Input id="kb-edit-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor="kb-edit-content">Text</FieldLabel>
        <Textarea
          id="kb-edit-content"
          rows={14}
          maxLength={200_000}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className="max-h-[55vh] min-h-60"
        />
      </Field>
      {save.error && <p className="text-destructive">{save.error.message}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!dirty || !title.trim() || !content.trim() || save.isPending}>
          {save.isPending && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  )
}
