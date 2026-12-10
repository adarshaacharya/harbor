import type { SkillFile, SkillFileFlag, SkillFileRead } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { FileUp } from 'lucide-react'
import { type DragEvent, type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { importSkill, playbooksQuery, readSkillFile, skillFileFlags, testChatsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

const hasFile = (e: DragEvent) => e.dataTransfer.types.includes('Files')

/**
 * Adding something from a file: the "Add from file" button, and `drop` around a list so a file dropped on it is read
 * too. `read` is what the server read from it, for the caller's check sheet; `close` clears it.
 */
export function useFileImport<R>(readFile: (file: File) => Promise<R>, what: 'skill' | 'agent') {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const read = useMutation({ mutationFn: readFile, onError: (err) => toast.error(err.message) })
  const open = (file: File | undefined) => file && read.mutate(file)

  const button = (
    <Button
      variant="outline"
      size={what === 'agent' ? 'sm' : 'default'}
      className={what === 'skill' ? 'max-md:h-10' : undefined}
      disabled={read.isPending}
      onClick={() => input.current?.click()}
    >
      {read.isPending ? <Spinner /> : <FileUp data-icon="inline-start" />}
      Add from file
    </Button>
  )
  const picker = (
    <input
      ref={input}
      type="file"
      accept={what === 'skill' ? '.zip,.md,application/zip,text/markdown' : '.zip,application/zip'}
      aria-label={what === 'skill' ? 'Skill file' : 'Agent file'}
      className="hidden"
      onChange={(e) => {
        open(e.target.files?.[0])
        e.target.value = ''
      }}
    />
  )
  const drop = (children: ReactNode) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping a file is a shortcut; "Add from file" is the way in
    <div
      className="relative"
      onDragOver={(e) => {
        if (!hasFile(e)) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!hasFile(e)) return
        e.preventDefault()
        setDragging(false)
        open(e.dataTransfer.files[0])
      }}
    >
      {children}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl border-[1.5px] border-dashed border-foreground/30 bg-background/85 text-[13px]">
          <span className="font-medium text-foreground">
            Drop {what === 'skill' ? 'a skill' : 'an agent'} file to add it
          </span>
        </div>
      )}
    </div>
  )
  return {
    button,
    picker,
    drop,
    choose: () => input.current?.click(),
    read: read.data ?? null,
    close: () => read.reset(),
  }
}

/**
 * Adding a skill from a file (another shop's, or any SKILL.md in the open Agent Skills format): "Add from file" or a
 * file dropped on the list, then a check of what it says before it's added, off until its tests pass.
 */
export function useSkillFile() {
  const file = useFileImport(readSkillFile, 'skill')
  const drop = (children: ReactNode) => (
    <>
      {file.drop(children)}
      {file.picker}
      <CheckSkillFile read={file.read} onClose={file.close} />
    </>
  )
  return { button: file.button, drop, choose: file.choose }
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

/** What a skill file says, with the lines worth a look, before it's added. */
function CheckSkillFile({ read, onClose }: { read: SkillFileRead | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const add = useMutation({
    mutationFn: () => {
      if (!read) throw new Error('No file')
      return importSkill({ fileName: read.fileName, skill: read.skill })
    },
    onSuccess: async (skill) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey }),
        queryClient.invalidateQueries({ queryKey: testChatsQuery.queryKey }),
      ])
      onClose()
      toast.success(`Added “${skill.name}”`)
      void navigate({ to: '/agents/skills/$skillId', params: { skillId: skill.id } })
    },
    onError: (err) => toast.error(err.message),
  })
  const skill = read?.skill
  // Links and contacts come with the file; the AI's look at the rest follows (one cheap call).
  const checked = useQuery({
    queryKey: ['skill-file-flags', read?.fileName, read?.skill],
    queryFn: () => skillFileFlags(read?.skill as SkillFileRead['skill']),
    enabled: read !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const flags = checked.data?.flags ?? read?.flags ?? []
  const quotes = flags.map((f) => f.quote)
  return (
    <Sheet open={read !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-lg">
        <SheetHeader className="border-b px-4 py-3.5">
          <SheetTitle>Add “{read?.name}”?</SheetTitle>
          <SheetDescription className="font-mono text-xs">{read?.fileName}</SheetDescription>
        </SheetHeader>
        {skill && read && (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
            <Part label="When">
              <Marked text={skill.trigger} quotes={quotes} />
            </Part>
            <Part label="Steps">
              <Marked text={skill.instructions} quotes={quotes} />
            </Part>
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
            <FlagList flags={flags} checking={checked.isPending} />
            <TestList tests={skill.tests} none="None. Your shop assistant’s tests run with it instead." />
            {read.leftOut.length > 0 && <p className="text-muted-foreground">Left out: {read.leftOut.join(' · ')}.</p>}
          </div>
        )}
        <SheetFooter className="flex-row items-center gap-2 border-t px-4 py-3">
          <span className={cn('me-auto text-xs text-muted-foreground')}>It stays off until its tests pass.</span>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={add.isPending || !read} onClick={() => add.mutate()}>
            {add.isPending && <Spinner />}
            Add skill
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
