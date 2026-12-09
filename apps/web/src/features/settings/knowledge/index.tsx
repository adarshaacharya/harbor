import {
  KNOWLEDGE_KINDS,
  type KnowledgeSource,
  knowledgeTextBody,
  knowledgeUrlBody,
  updateKnowledgeBody,
} from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatDistanceToNow } from 'date-fns'
import {
  BookOpen,
  Eye,
  EyeOff,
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
import { z } from 'zod'
import { ViewTabs } from '@/components/data/view-tabs'
import { submitWith, useAppForm } from '@/components/form'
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
import { Badge } from '@/components/ui/badge'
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
import { FieldError } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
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
import { endsText, today } from '../components/ends'
import { LearnedTag, useLearned } from '../components/learned-tag'
import { KnowledgeHistory } from './history'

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

/** Under the optional last day the AI uses an entry (a sale or a notice that ends). */
const UNTIL_HINT = 'Optional. The AI stops using it after this day.'

const kindIcon = { text: FileText, url: Globe, file: FileUp } as const

type AddMode = 'text' | 'url' | 'file'

export function SettingsKnowledge() {
  const { data: sources = [], isPending } = useQuery(knowledgeQuery)
  const learned = useLearned('knowledgeSourceId')
  const canEdit = useAbility().can('update', 'Workspace')
  const [adding, setAdding] = useState<{ mode: AddMode; title?: string; hint?: string } | null>(null)
  const [editing, setEditing] = useState<KnowledgeSource | null>(null)
  const total = sources.filter((s) => s.enabled && !s.ended).reduce((n, s) => n + s.chars, 0)

  return (
    <ContentSection
      desc="Facts the AI answers from: FAQs, policies, prices, pages. One topic per entry works best."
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
              <SourceRow
                key={source.id}
                source={source}
                canEdit={canEdit}
                onEdit={() => setEditing(source)}
                learned={learned.get(source.id)}
              />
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
  const ends = endsText(source)
  return `${where}${source.public ? ' · On help page' : ''}${ends ? ` · ${ends}` : ''} · ${source.chars.toLocaleString()} characters · updated ${formatDistanceToNow(new Date(source.updatedAt), { addSuffix: true })}`
}

function SourceRow({
  source,
  canEdit,
  onEdit,
  learned,
}: {
  source: KnowledgeSource
  canEdit: boolean
  onEdit: () => void
  learned?: string | null
}) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const Icon = kindIcon[source.kind]
  const refetch = () => void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateKnowledge(source.id, { enabled }),
    onSuccess: refetch,
    onError: (err) => toast.error(err.message),
  })
  const share = useMutation({
    mutationFn: (on: boolean) => updateKnowledge(source.id, { public: on }),
    onSuccess: (_, on) => {
      toast.success(on ? 'Shown on your help page' : 'Hidden from your help page')
      refetch()
    },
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
  const inUse = enabled && !source.ended

  return (
    <li className={cn('flex items-center gap-3 px-4 py-3', !inUse && 'bg-muted/40')}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-col text-start" disabled={!canEdit}>
        <span
          className={cn(
            'flex items-center gap-2 truncate font-medium',
            inUse ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <span className="truncate">{source.title}</span>
          {source.ended && <Badge variant="outline">Ended</Badge>}
        </span>
        <span className="truncate text-xs text-muted-foreground">{describe(source)}</span>
        {source.error && <span className="truncate text-xs text-destructive">{source.error}</span>}
      </button>
      {learned !== undefined && <LearnedTag chat={learned} />}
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
              <DropdownMenuItem onClick={() => share.mutate(!source.public)}>
                {source.public ? <EyeOff /> : <Eye />}
                {source.public ? 'Hide from help page' : 'Show on help page'}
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

// The server's rules for whichever kind is being added.
const addForm = z
  .object({
    mode: z.enum(KNOWLEDGE_KINDS),
    title: z.string(),
    content: z.string(),
    url: z.string(),
    file: z.instanceof(File).nullable(),
    endsOn: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'file') {
      if (!v.file) ctx.addIssue({ code: 'custom', message: 'Choose a file', path: ['file'] })
      return
    }
    const result = v.mode === 'url' ? knowledgeUrlBody.safeParse({ url: v.url.trim() }) : knowledgeTextBody.safeParse(v)
    for (const issue of result.error?.issues ?? [])
      ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path })
  })

function AddForm({
  initial,
  onDone,
}: {
  initial: { mode: AddMode; title?: string; hint?: string }
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)

  const add = useMutation({
    mutationFn: (value: z.input<typeof addForm>) => {
      const endsOn = value.endsOn || null
      if (value.mode === 'url') return addKnowledgeUrl(value.url.trim(), endsOn)
      if (value.mode === 'file' && value.file) return addKnowledgeFile(value.file, endsOn)
      return addKnowledgeText({ title: value.title.trim(), content: value.content.trim(), endsOn })
    },
    onSuccess: (source) => {
      toast.success(`Added ${source.title} (${source.chars.toLocaleString()} characters)`)
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: {
      mode: initial.mode,
      title: initial.title ?? '',
      content: '',
      url: '',
      file: null,
      endsOn: '',
    } as z.input<typeof addForm>,
    validators: { onChange: addForm },
    onSubmit: ({ value }) => add.mutateAsync(value),
  })
  const mode = useStore(form.store, (s) => s.values.mode)
  const submitted = useStore(form.store, (s) => s.submissionAttempts > 0)

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>Add knowledge</DialogTitle>
          <DialogDescription>Write an answer, import a page from your website, or upload a document.</DialogDescription>
        </DialogHeader>
        <form.Field name="mode">
          {(field) => (
            <ViewTabs
              label="Source"
              value={field.state.value}
              onChange={(m) => {
                field.handleChange(m)
                add.reset()
              }}
              tabs={[
                { value: 'text', label: 'Write' },
                { value: 'url', label: 'Web page' },
                { value: 'file', label: 'File' },
              ]}
              className="self-start"
            />
          )}
        </form.Field>

        {mode === 'text' && (
          <>
            <form.AppField name="title">
              {(field) => <field.TextField label="Title" maxLength={120} placeholder="Returns and exchanges" />}
            </form.AppField>
            <form.AppField name="content">
              {(field) => (
                <field.MarkdownField
                  label="Answer"
                  minRows={7}
                  placeholder={
                    initial.hint ??
                    'Exchanges within 7 days if unworn with tags. Sale items cannot be returned. Refunds are given as store credit.'
                  }
                  description="Write it the way you would explain it to a new shop assistant."
                />
              )}
            </form.AppField>
          </>
        )}

        {mode === 'url' && (
          <form.AppField name="url">
            {(field) => (
              <field.TextField
                label="Page address"
                type="url"
                placeholder="https://yourshop.com/shipping"
                description="One page at a time, such as your FAQ, shipping or returns page. Use “Fetch again” after you update it."
              />
            )}
          </form.AppField>
        )}

        {mode === 'file' && (
          <form.Field name="file">
            {(field) => (
              <>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center transition-colors hover:bg-accent"
                >
                  <FileUp className="size-6 text-muted-foreground" />
                  <span className="font-medium">{field.state.value ? field.state.value.name : 'Choose a file'}</span>
                  <span className="text-xs text-muted-foreground">PDF, text, Markdown or CSV, up to 10 MB</span>
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  hidden
                  accept=".pdf,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv"
                  onChange={(e) => field.handleChange(e.target.files?.[0] ?? null)}
                />
                {submitted && !field.state.meta.isValid && <FieldError errors={field.state.meta.errors} />}
              </>
            )}
          </form.Field>
        )}

        <form.AppField name="endsOn">
          {(field) => (
            <field.TextField
              label="Until"
              type="date"
              min={today()}
              className="[&_input]:w-44"
              description={UNTIL_HINT}
            />
          )}
        </form.AppField>
        <form.FormError error={add.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>{mode === 'url' ? 'Import page' : mode === 'file' ? 'Upload' : 'Add'}</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}

function EditForm({ source, onDone }: { source: KnowledgeSource; onDone: () => void }) {
  const { data } = useQuery(knowledgeSourceQuery(source.id))
  if (!data) return <Skeleton className="h-80" />
  return <EditFields source={{ ...source, content: data.content }} onDone={onDone} />
}

// The server's rules for an edit, with both fields kept.
const editForm = z.object({
  title: updateKnowledgeBody.shape.title.unwrap(),
  content: updateKnowledgeBody.shape.content.unwrap(),
  endsOn: z.string(),
})

function EditFields({ source, onDone }: { source: KnowledgeSource & { content: string }; onDone: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: ({ title, content, endsOn }: z.infer<typeof editForm>) =>
      updateKnowledge(source.id, {
        ...(title.trim() !== source.title && { title: title.trim() }),
        ...(content.trim() !== source.content && { content: content.trim() }),
        ...(endsOn !== (source.endsOn ?? '') && { endsOn: endsOn || null }),
      }),
    onSuccess: () => {
      toast.success('Saved')
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] })
      onDone()
    },
  })
  const form = useAppForm({
    defaultValues: { title: source.title, content: source.content, endsOn: source.endsOn ?? '' },
    validators: { onChange: editForm },
    onSubmit: ({ value }) => save.mutateAsync(value),
  })
  const dirty = useStore(
    form.store,
    (s) =>
      s.values.title.trim() !== source.title ||
      s.values.content.trim() !== source.content ||
      s.values.endsOn !== (source.endsOn ?? ''),
  )

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle>Edit knowledge</DialogTitle>
          <DialogDescription>
            {source.kind === 'text'
              ? 'Changes apply to the next reply.'
              : 'This is the text taken from the original. Trim anything the assistant should not use.'}
          </DialogDescription>
        </DialogHeader>
        <form.AppField name="title">{(field) => <field.TextField label="Title" maxLength={120} />}</form.AppField>
        <form.AppField name="content">
          {(field) =>
            // Written knowledge edits like it was added; text taken from a page or file can be long, so it stays plain.
            source.kind === 'text' ? (
              <field.MarkdownField label="Answer" minRows={7} />
            ) : (
              <field.TextareaField
                label="Text"
                rows={14}
                maxLength={200_000}
                className="[&_textarea]:max-h-[55vh] [&_textarea]:min-h-60"
              />
            )
          }
        </form.AppField>
        <form.AppField name="endsOn">
          {(field) => (
            <field.TextField
              label="Until"
              type="date"
              min={today()}
              className="[&_input]:w-44"
              description={UNTIL_HINT}
            />
          )}
        </form.AppField>
        {source.kind === 'text' && <KnowledgeHistory sourceId={source.id} onRestored={onDone} />}
        <form.FormError error={save.error} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton disabled={!dirty}>Save</form.SubmitButton>
        </DialogFooter>
      </form>
    </form.AppForm>
  )
}
