import type { ArtifactItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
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
 * Artifacts on the Agents page: jobs customers finish by tapping in the chat, each with the skill it's made from,
 * whether it's on, and how it's doing; the Library's ready ones below, and New artifact from a skill or a line.
 */
export function ArtifactsTab() {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data } = useQuery(artifactsQuery)
  const [making, setMaking] = useState(false)
  const add = useNew()
  if (!data) return <Skeleton className="m-6 h-40 max-w-5xl" />
  return (
    <div className="flex max-w-5xl flex-col gap-7 px-4 pt-5 pb-12 md:px-6">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-muted-foreground">Jobs customers finish by tapping, made from your skills.</p>
        {canEdit && (
          <Button size="sm" onClick={() => setMaking(true)}>
            New artifact
          </Button>
        )}
      </div>
      {data.artifacts.length > 0 ? (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="py-2 pe-3 text-start font-medium">Artifact</th>
              <th className="py-2 pe-3 text-start font-medium max-md:hidden">Made from</th>
              <th className="py-2 pe-3 text-start font-medium">Status</th>
              <th className="py-2 pe-3 text-end font-medium max-sm:hidden">Opened · 7 days</th>
              <th className="py-2 pe-3 text-end font-medium max-sm:hidden">Finished</th>
            </tr>
          </thead>
          <tbody>
            {data.artifacts.map((a) => (
              <Row key={a.id} artifact={a} />
            ))}
          </tbody>
        </table>
      ) : (
        <p className="rounded-[10px] border border-dashed px-4 py-6 text-center text-muted-foreground">
          None yet. Add a ready one below, or make your own.
        </p>
      )}
      {data.templates.length > 0 && (
        <section aria-label="Ready to add" className="flex flex-col gap-2.5">
          <h2 className="font-semibold text-foreground">Ready to add</h2>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {data.templates.map((t) => (
              <div key={t.key} className="flex flex-col gap-1.5 rounded-[10px] border p-3">
                <span className="font-medium text-foreground">{t.name}</span>
                <span className="text-xs text-muted-foreground">{t.opensOn}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-1 self-end"
                  disabled={!canEdit || add.isPending}
                  onClick={() => add.mutate({ template: t.key })}
                >
                  Add
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
      <NewArtifact open={making} onOpenChange={setMaking} />
    </div>
  )
}

function Row({ artifact: a }: { artifact: ArtifactItem }) {
  const finished = a.stats.opened ? Math.round((a.stats.finished / a.stats.opened) * 100) : null
  return (
    <tr className="border-b">
      <td className="py-2.5 pe-3">
        <Link
          to="/agents/artifacts/$artifactId"
          params={{ artifactId: a.id }}
          className="flex flex-col hover:underline-offset-2"
        >
          <span className="font-medium text-foreground">{a.name}</span>
          <span className="line-clamp-1 text-xs text-muted-foreground">
            {(a.definition ?? a.draft)?.opens_on ?? ''}
          </span>
        </Link>
      </td>
      <td className="py-2.5 pe-3 text-muted-foreground max-md:hidden">
        {a.skill ? `${a.skill.name}${a.skill.version ? ` · v${a.skill.version}` : ''}` : '–'}
      </td>
      <td className="py-2.5 pe-3">
        <span className="flex flex-wrap gap-1.5">
          <span
            className={cn(
              'rounded-[5px] px-1.5 text-xs font-medium',
              a.enabled ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground',
            )}
          >
            {a.enabled ? `On · v${a.version}` : a.version ? `Off · v${a.version}` : 'Draft'}
          </span>
          {a.draft && a.version > 0 && (
            <span className="rounded-[5px] bg-ai-soft px-1.5 text-xs font-medium text-ai">
              v{a.version + 1} waiting
            </span>
          )}
        </span>
      </td>
      <td className="py-2.5 pe-3 text-end tabular-nums max-sm:hidden">{a.stats.opened || '–'}</td>
      <td className="py-2.5 pe-3 text-end tabular-nums max-sm:hidden">{finished === null ? '–' : `${finished}%`}</td>
    </tr>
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
