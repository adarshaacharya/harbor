import { SKILL_FILE_MAX_BYTES, type SkillFile, type SkillFileFlag, type SkillFileRead, skillFile } from '@harbor/shared'
import { useStore } from '@tanstack/react-form'
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { submitWith, useAppForm } from '@/components/form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { type Accept, DropArea, Dropzone } from '@/components/ui/dropzone'
import { FormDialogBody, FormDialogContent, FormDialogFooter, FormDialogHeader } from '@/components/ui/form-dialog'
import { Spinner } from '@/components/ui/spinner'
import { importSkill, playbooksQuery, readSkillFile, skillFileFlags, testChatsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * Adding something from a file: the server reads it (no AI, nothing saved) and the owner reviews it in a dialog before
 * anything is added. `drop` wraps a list so a file dropped on it is read too.
 */
export function useFileImport<R>(readFile: (file: File) => Promise<R>, what: 'skill' | 'agent', accept: Accept) {
  const read = useMutation({ mutationFn: readFile, onError: (err) => toast.error(err.message) })
  const take = (file: File) => read.mutate(file)

  /** A list a file can be dropped on; `onDrop` opens the dialog. */
  const drop = (children: ReactNode, onDrop: () => void) => (
    <DropArea
      accept={accept}
      maxBytes={SKILL_FILE_MAX_BYTES}
      onFile={(file) => {
        take(file)
        onDrop()
      }}
      onReject={(problem) => toast.error(problem)}
      overlay={`Drop ${what === 'skill' ? 'a skill' : 'an agent'} file to check it`}
    >
      {children}
    </DropArea>
  )
  return { accept, drop, take, reading: read.isPending, read: read.data ?? null, reset: () => read.reset() }
}

export type FileImport<R> = ReturnType<typeof useFileImport<R>>

const SKILL_FILE_ACCEPT: Accept = { 'application/zip': ['.zip'], 'text/markdown': ['.md'] }

/** Adding a skill from a file (another shop's, or any SKILL.md in the open Agent Skills format). */
export function useSkillFile() {
  return useFileImport(readSkillFile, 'skill', SKILL_FILE_ACCEPT)
}

/**
 * The dialog for something from a file: drop or choose it, then `review` shows what will be added. Nothing is added
 * until the review's own Add.
 */
export function FileDialog<R>({
  open,
  onOpenChange,
  file,
  what,
  hint,
  review,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  file: FileImport<R>
  what: 'skill' | 'agent'
  hint: string
  /** What the file holds, with its own footer: `back` returns to choosing a file, `cancel` closes. */
  review: (read: R, back: () => void, cancel: () => void) => ReactNode
}) {
  const close = (next: boolean) => {
    onOpenChange(next)
    if (!next) file.reset()
  }
  return (
    <Dialog open={open} onOpenChange={close}>
      <FormDialogContent className="sm:max-w-3xl">
        {file.read ? (
          review(file.read, file.reset, () => close(false))
        ) : (
          <>
            <FormDialogHeader
              title={what === 'skill' ? 'Skill from a file' : 'Agent from a file'}
              description="You check what’s in it before it’s added."
            />
            <FormDialogBody>
              <Dropzone
                accept={file.accept}
                maxBytes={SKILL_FILE_MAX_BYTES}
                onFile={file.take}
                busy={file.reading}
                label={what === 'skill' ? 'Skill file' : 'Agent file'}
                title="Drop a file here, or click to choose"
                hint={hint}
              />
            </FormDialogBody>
            <FormDialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
            </FormDialogFooter>
          </>
        )}
      </FormDialogContent>
    </Dialog>
  )
}

export function SkillFileDialog({
  open,
  onOpenChange,
  file,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  file: FileImport<SkillFileRead>
}) {
  return (
    <FileDialog
      open={open}
      onOpenChange={onOpenChange}
      file={file}
      what="skill"
      hint="A SKILL.md, or a .zip with one or more skills. Up to 1 MB."
      review={(read, back, cancel) => (
        <CheckSkillFile
          read={read}
          onBack={back}
          onCancel={cancel}
          onDone={() => {
            onOpenChange(false)
            file.reset()
          }}
        />
      )}
    />
  )
}

/** The file under review, and the way back to choosing another. */
export function FileLine({ name, onBack }: { name: string; onBack: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px]">
      <span className="truncate font-mono text-xs text-muted-foreground">{name}</span>
      <button
        type="button"
        onClick={onBack}
        className="shrink-0 font-medium text-foreground underline underline-offset-2 hover:no-underline"
      >
        Choose another
      </button>
    </div>
  )
}

/** Text with the flagged words marked, so the owner sees where each one is. */
export function Marked({ text, quotes }: { text: string; quotes: string[] }) {
  const wanted = quotes.filter(Boolean).map((q) => q.toLowerCase())
  if (!wanted.length) return <>{text}</>
  const lower = text.toLowerCase()
  const parts: ReactNode[] = []
  let at = 0
  while (at < text.length) {
    const hits = wanted.map((q) => ({ q, i: lower.indexOf(q, at) })).filter((h) => h.i >= 0)
    const next = hits.sort((a, b) => a.i - b.i)[0]
    if (!next) break
    parts.push(text.slice(at, next.i))
    parts.push(
      <mark
        key={next.i}
        className="rounded-[3px] bg-warning/15 px-0.5 text-foreground shadow-[inset_0_-1px_0] shadow-warning"
      >
        {text.slice(next.i, next.i + next.q.length)}
      </mark>,
    )
    at = next.i + next.q.length
  }
  parts.push(text.slice(at))
  return <>{parts}</>
}

export function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-foreground">{label}</span>
      <div className="rounded-lg border px-3 py-2 whitespace-pre-wrap text-foreground">{children}</div>
    </div>
  )
}

/** The lines worth a look before adding something from a file, while the AI's look is still coming. */
export function FlagList({ flags, checking }: { flags: SkillFileFlag[]; checking: boolean }) {
  if (!flags.length && !checking) return null
  return (
    <section aria-label="Check before adding" className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-1.5 font-mono text-[10.5px] tracking-wide text-faint-foreground uppercase">
        Check before adding
        {checking && <Spinner className="size-3" />}
      </h3>
      {flags.map((f) => (
        <div key={`${f.quote}-${f.why}`} className="flex flex-col gap-0.5 rounded-lg bg-warning/10 px-3 py-2">
          {f.quote && <span className="font-mono text-xs text-foreground">“{f.quote}”</span>}
          <span className="text-xs text-warning">{f.why}</span>
        </div>
      ))}
    </section>
  )
}

/** The tests something from a file comes with. */
export function TestList({ tests, none }: { tests: SkillFile['tests']; none: string }) {
  return (
    <section aria-label="Tests" className="flex flex-col">
      <h3 className="pb-1 font-mono text-[10.5px] tracking-wide text-faint-foreground uppercase">
        Tests · {tests.length}
      </h3>
      {tests.length === 0 ? (
        <p className="text-muted-foreground">{none}</p>
      ) : (
        tests.map((t) => (
          <div key={t.customer} className="flex flex-col border-t py-2 first:border-t-0">
            <span className="text-foreground">“{t.customer}”</span>
            <span className="text-muted-foreground">{t.expect}</span>
          </div>
        ))
      )}
    </section>
  )
}

export const skillWords = skillFile.pick({ name: true, trigger: true, instructions: true })

/** A skill from a file as the owner edits it: whether to add it, and its words. */
export type SkillPick = { pick: boolean; name: string; trigger: string; instructions: string }

export const skillPicks = (skills: Pick<SkillFile, 'trigger' | 'instructions'>[], names: string[]): SkillPick[] =>
  skills.map((s, i) => ({ pick: true, name: names[i] ?? '', trigger: s.trigger, instructions: s.instructions }))

/** The server's rules for the ticked skills, as form errors under `skills[i].…`. */
export function skillErrors(skills: SkillPick[], skip?: (i: number) => boolean) {
  const fields: Record<string, string> = {}
  skills.forEach((s, i) => {
    if (!s.pick || skip?.(i)) return
    const r = skillWords.safeParse(s)
    if (!r.success)
      for (const issue of r.error.issues) fields[`skills[${i}].${String(issue.path[0])}`] ??= issue.message
  })
  return fields
}

/** Whether any of skill `i`'s words has an error showing. */
export const skillHasError = (meta: Record<string, { errors?: unknown[] } | undefined>, i: number) =>
  (['name', 'trigger', 'instructions'] as const).some((k) => meta[`skills[${i}].${k}`]?.errors?.length)

/** One skill in a list from a file: a tick to add it, and its words when opened. */
export function SkillRow({
  name,
  trigger,
  checked,
  onCheckedChange,
  disabled,
  open,
  onToggle,
  note,
  children,
}: {
  name: string
  trigger: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  open: boolean
  onToggle: () => void
  /** Beside the name: Added, Needs a fix, or how many lines to check. */
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-3 px-4 py-3">
        <Checkbox
          aria-label={`Add ${name}`}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(c) => onCheckedChange(c === true)}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-3 text-start"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium text-foreground">{name}</span>
            <span className="truncate text-muted-foreground">{trigger}</span>
          </span>
          {note}
          <ChevronDown
            className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          />
        </button>
      </div>
      {open && <div className="flex flex-col gap-5 border-t bg-muted/20 px-4 py-5">{children}</div>}
    </li>
  )
}

/** The note beside a skill's name in a list. */
export function SkillNote({ done, error, toCheck }: { done?: boolean; error?: boolean; toCheck?: number }) {
  if (done) return <span className="shrink-0 text-xs text-muted-foreground">Added</span>
  if (error) return <span className="shrink-0 text-xs text-destructive">Needs a fix</span>
  if (!toCheck) return null
  return (
    <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">{toCheck} to check</span>
  )
}

/** What a skill from a file brings besides its words: hand-over lines, tone, and its tests unless `none` is left out. */
export function SkillExtras({ skill, quotes, none }: { skill: SkillFile; quotes: string[]; none?: string }) {
  return (
    <>
      {skill.handOver.length > 0 && (
        <Part label="Hand to the team when">
          <Marked text={skill.handOver.map((l) => `• ${l}`).join('\n')} quotes={quotes} />
        </Part>
      )}
      {skill.tone && (
        <Part label="Tone">
          <Marked text={skill.tone} quotes={quotes} />
        </Part>
      )}
      {none !== undefined && <TestList tests={skill.tests} none={none} />}
    </>
  )
}

type Words = Pick<SkillFile, 'name' | 'trigger' | 'instructions'>

/**
 * What a skill file holds, editable, with the lines worth a look, before it's added. A file with several skills lists
 * them with a tick each: the owner opens one to change its words, and adds the ticked ones.
 */
function CheckSkillFile({
  read,
  onBack,
  onCancel,
  onDone,
}: {
  read: SkillFileRead
  onBack: () => void
  onCancel: () => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const many = read.skills.length > 1
  const [openAt, setOpenAt] = useState<number | null>(many ? null : 0)
  // Added before a later one failed: kept, and not added twice.
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set())
  const add = useMutation({
    mutationFn: async (picks: { at: number; words: Words }[]) => {
      const made: { id: string; name: string }[] = []
      for (const { at, words } of picks) {
        const skill = read.skills[at]?.skill
        if (!skill) continue
        made.push(await importSkill({ fileName: read.fileName, skill: { ...skill, ...words } }))
        setAdded((s) => new Set(s).add(at))
      }
      return made
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: testChatsQuery.queryKey }),
      ]),
    onSuccess: (made) => {
      onDone()
      const [one] = made
      if (made.length === 1 && one) {
        toast.success(`Added “${one.name}”`)
        void navigate({ to: '/agents/skills/$skillId', params: { skillId: one.id } })
      } else {
        toast.success(`Added ${made.length} skills`)
        void navigate({ to: '/agents', search: { tab: 'skills' } })
      }
    },
  })
  const form = useAppForm({
    defaultValues: {
      skills: skillPicks(
        read.skills.map((s) => s.skill),
        read.skills.map((s) => s.name),
      ),
    },
    validators: {
      // The server's rules, for the ticked ones only.
      onChange: ({ value }) => {
        const fields = skillErrors(value.skills)
        return Object.keys(fields).length ? { fields } : undefined
      },
    },
    onSubmit: ({ value }) =>
      add.mutateAsync(
        value.skills.flatMap((s, at) =>
          s.pick && !added.has(at)
            ? [{ at, words: { name: s.name, trigger: s.trigger, instructions: s.instructions } }]
            : [],
        ),
      ),
  })
  const values = useStore(form.store, (s) => s.values.skills)
  const errored = useStore(form.store, (s) => s.fieldMeta)
  // Links and contacts come with the file; the AI's look at the rest follows (one cheap call per skill).
  const checks = useQueries({
    queries: read.skills.map((s) => ({
      queryKey: ['skill-file-flags', read.fileName, s.skill],
      queryFn: () => skillFileFlags(s.skill),
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
    })),
  })
  const flagsAt = (i: number) => checks[i]?.data?.flags ?? read.skills[i]?.flags ?? []
  const picked = values.filter((s, i) => s.pick && !added.has(i)).length
  const hasError = (i: number) => skillHasError(errored, i)

  const fields = (i: number) => {
    const item = read.skills[i]
    if (!item) return null
    const flags = flagsAt(i)
    const quotes = flags.map((f) => f.quote)
    return (
      <>
        <FlagList flags={flags} checking={!!checks[i]?.isPending} />
        <form.AppField name={`skills[${i}].name`}>
          {(field) => <field.TextField label="Name" maxLength={80} />}
        </form.AppField>
        <form.AppField name={`skills[${i}].trigger`}>
          {(field) => <field.TextareaField label="When" maxLength={500} rows={2} />}
        </form.AppField>
        <form.AppField name={`skills[${i}].instructions`}>
          {(field) => <field.MarkdownField label="Do" minRows={many ? 6 : 8} />}
        </form.AppField>
        <SkillExtras skill={item.skill} quotes={quotes} none="None. Your shop assistant’s tests run with it instead." />
        {item.leftOut.length > 0 && <p className="text-muted-foreground">Left out: {item.leftOut.join(' · ')}.</p>}
      </>
    )
  }

  return (
    <form.AppForm>
      <form onSubmit={submitWith(form)} noValidate className="flex min-h-0 flex-1 flex-col">
        <FormDialogHeader
          title={many ? `Add skills from this file?` : `Add “${values[0]?.name || read.skills[0]?.name}”?`}
          description={
            many ? `${read.skills.length} skills in it. Tick the ones to add; open one to change it.` : undefined
          }
        >
          <FileLine name={read.fileName} onBack={onBack} />
        </FormDialogHeader>
        <FormDialogBody>
          {many ? (
            <ul aria-label="Skills in the file" className="flex flex-col divide-y rounded-[10px] border">
              {read.skills.map((item, i) => {
                const done = added.has(i)
                return (
                  <form.Field
                    // biome-ignore lint/suspicious/noArrayIndexKey: the file's list never changes order, and two skills in it may share a name
                    key={i}
                    name={`skills[${i}].pick`}
                  >
                    {(field) => (
                      <SkillRow
                        name={values[i]?.name || item.name}
                        trigger={values[i]?.trigger ?? ''}
                        checked={done || field.state.value}
                        onCheckedChange={field.handleChange}
                        disabled={done}
                        open={openAt === i}
                        onToggle={() => setOpenAt(openAt === i ? null : i)}
                        note={<SkillNote done={done} error={hasError(i)} toCheck={flagsAt(i).length} />}
                      >
                        {fields(i)}
                      </SkillRow>
                    )}
                  </form.Field>
                )
              })}
            </ul>
          ) : (
            <div className="flex flex-col gap-5">{fields(0)}</div>
          )}
          {read.leftOut.length > 0 && <p className="text-muted-foreground">Left out: {read.leftOut.join(' · ')}.</p>}
          <form.FormError error={add.error} />
        </FormDialogBody>
        <FormDialogFooter>
          <p className="me-auto text-xs text-muted-foreground">
            {many ? 'They stay off until their tests pass.' : 'Stays off until its tests pass.'}
          </p>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <form.SubmitButton {...(picked === 0 && { disabled: true })}>
            {many ? `Add ${picked} ${picked === 1 ? 'skill' : 'skills'}` : 'Add skill'}
          </form.SubmitButton>
        </FormDialogFooter>
      </form>
    </form.AppForm>
  )
}
