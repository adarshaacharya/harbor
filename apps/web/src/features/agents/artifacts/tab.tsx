import type { ArtifactItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ClipboardList, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useAbility } from '@/hooks/use-ability'
import { artifactsQuery, createArtifact, playbooksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * Artifacts on the Agents page: forms customers tap through in the chat. Yours as cards, each with
 * the skill it's made from, whether it's on and how it's doing; or, with `library`, the prebuilt ones to add. New ones
 * start from the page's New menu (`making`).
 */
export function ArtifactsTab({
  library,
  making,
  onMaking,
}: {
  library: boolean
  making: boolean
  onMaking: (open: boolean) => void
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(artifactsQuery)
  const add = useNew()
  if (!data) return <Skeleton className="h-40 rounded-[10px]" />
  const grid = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'
  return (
    <>
      {library ? (
        data.templates.length > 0 ? (
          <ul aria-label="Prebuilt artifacts" className={grid}>
            {data.templates.map((t) => (
              <li key={t.key} className="flex flex-col gap-3 rounded-[10px] border p-3.5">
                <span className="flex items-start gap-3">
                  <FormTile />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium text-foreground">{t.name}</span>
                    <span className="line-clamp-2 text-muted-foreground">{t.opensOn}</span>
                  </span>
                </span>
                <span className="mt-auto flex items-center justify-end border-t pt-2.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canEdit || add.isPending}
                    onClick={() => add.mutate({ template: t.key })}
                    aria-label={`Add ${t.name}`}
                  >
                    <Plus data-icon="inline-start" />
                    Add
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-[10px] border border-dashed px-4 py-6 text-center text-muted-foreground">
            You have them all.
          </p>
        )
      ) : data.artifacts.length > 0 ? (
        <ul aria-label="Your artifacts" className={grid}>
          {data.artifacts.map((a) => (
            <li key={a.id}>
              <FormCard artifact={a} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[10px] border border-dashed px-4 py-6 text-center text-muted-foreground">
          None yet. Add a prebuilt one, or make your own with New.
        </p>
      )}
      <NewArtifact open={making} onOpenChange={onMaking} />
    </>
  )
}

function FormTile() {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] border bg-background text-muted-foreground">
      <ClipboardList className="size-4.5" />
    </span>
  )
}

/** One artifact as a card, the same shape as the agent and skill cards; it opens the form's page. */
function FormCard({ artifact: a }: { artifact: ArtifactItem }) {
  const finished = a.stats.opened ? Math.round((a.stats.finished / a.stats.opened) * 100) : null
  return (
    <Link
      to="/agents/artifacts/$artifactId"
      params={{ artifactId: a.id }}
      className={cn(
        'flex h-full flex-col gap-3 rounded-[10px] border p-3.5 transition-colors hover:bg-accent/40',
        !a.enabled && 'bg-muted/40',
      )}
    >
      <span className="flex items-start gap-3">
        <FormTile />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate font-medium text-foreground">{a.name}</span>
          <span className="line-clamp-2 text-muted-foreground">{(a.definition ?? a.draft)?.opens_on ?? ''}</span>
        </span>
      </span>
      <span className="truncate text-muted-foreground tabular-nums">
        {a.stats.opened ? `Opened ${a.stats.opened} times this week · ${finished}% finished` : 'Not opened this week'}
      </span>
      <span className="mt-auto flex items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground">
        <span
          className={cn(
            'rounded-[5px] px-1.5 font-medium',
            a.enabled ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground',
          )}
        >
          {a.enabled ? `On · v${a.version}` : a.version ? `Off · v${a.version}` : 'Draft'}
        </span>
        {a.draft && a.version > 0 && (
          <span className="rounded-[5px] bg-ai-soft px-1.5 font-medium text-ai">v{a.version + 1} waiting</span>
        )}
        {a.skill && <span className="min-w-0 truncate">From {a.skill.name}</span>}
      </span>
    </Link>
  )
}

/** Adds one (a template, a skill, a line): the AI drafts it, and its page opens for the owner to check. */
function useNew() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: createArtifact,
    onSuccess: (a) => {
      void queryClient.invalidateQueries({ queryKey: artifactsQuery.queryKey })
      void navigate({ to: '/agents/artifacts/$artifactId', params: { artifactId: a.id } })
    },
    onError: (err) => toast.error(err.message),
  })
}

/** New artifact: from one of the shop's skills (its words become the steps), or a line saying what it should do. */
function NewArtifact({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: skills = [] } = useQuery(playbooksQuery)
  const [skill, setSkill] = useState<string | null>(null)
  const [words, setWords] = useState('')
  const add = useNew()
  const ready = skill !== null || words.trim().length >= 10
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 text-[13px] sm:max-w-md">
        <SheetHeader className="border-b px-5 py-3.5">
          <SheetTitle className="pe-8 text-[15px]">New artifact</SheetTitle>
          <SheetDescription className="sr-only">Make it from a skill, or say what it should do</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 font-medium text-foreground">Make it from a skill</legend>
            <div className="flex max-h-64 flex-col overflow-y-auto rounded-[10px] border">
              {skills.map((p) => (
                <label
                  key={p.id}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 border-t px-3 py-2 first:border-t-0',
                    skill === p.id ? 'bg-accent' : 'hover:bg-accent/50',
                  )}
                >
                  <input
                    type="radio"
                    name="artifact-skill"
                    checked={skill === p.id}
                    onChange={() => {
                      setSkill(p.id)
                      setWords('')
                    }}
                  />
                  <span className="text-foreground">{p.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
            or
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="artifact-words" className="font-medium text-foreground">
              Say what it should do
            </label>
            <Textarea
              id="artifact-words"
              value={words}
              onChange={(e) => {
                setWords(e.target.value.slice(0, 1000))
                setSkill(null)
              }}
              rows={4}
              placeholder="Let customers book a tailoring appointment: the service, their measurements and a day."
            />
          </div>
        </div>
        <SheetFooter className="flex-row justify-end gap-2 border-t px-5 py-3">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!ready || add.isPending}
            onClick={() => add.mutate(skill ? { playbookId: skill } : { words: words.trim() })}
          >
            {add.isPending && <Spinner data-icon="inline-start" />}
            {add.isPending ? 'Drafting' : 'Draft it'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
