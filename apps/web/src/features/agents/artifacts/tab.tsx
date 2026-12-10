import type { ArtifactItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ClipboardList, Plus, Workflow } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { MarkdownEditor } from '@/components/markdown-editor'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import {
  FormDialogBody,
  FormDialogContent,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogSection,
} from '@/components/ui/form-dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { artifactsQuery, createArtifact, playbooksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'

/**
 * Artifacts on the Agents page: forms customers tap through in the chat. Yours as cards, each with
 * the skill it's made from, whether it's on and how it's doing; or, with `library`, the prebuilt ones to add. New ones
 * start from the page's New menu ({@link NewArtifactDialog}).
 */
export function ArtifactsTab({ library }: { library: boolean }) {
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

/**
 * New artifact, in the same dialog as a new skill or agent: from one of the shop's skills (its words become the steps),
 * or described in the owner's words. The AI drafts it and its page opens for the owner to check.
 */
export function NewArtifactDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: skills = [] } = useQuery(playbooksQuery)
  const [skill, setSkill] = useState<string | null>(null)
  const [words, setWords] = useState('')
  const add = useNew()
  const ready = skill !== null || words.trim().length >= 10
  const draft = () => {
    if (ready && !add.isPending) add.mutate(skill ? { playbookId: skill } : { words: words.trim().slice(0, 1000) })
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FormDialogContent>
        <FormDialogHeader
          title="New artifact"
          description="Steps a customer taps through in a chat, like a return form or a booking."
        />
        <FormDialogBody>
          <FormDialogSection title="Describe it" hint="What it asks the customer, and what happens at the end.">
            <MarkdownEditor
              id="artifact-words"
              value={words}
              onChange={(v) => {
                setWords(v)
                if (v.trim()) setSkill(null)
              }}
              minRows={8}
              placeholder="Let customers book a tailoring appointment: the service, their measurements and a day. Tell them we confirm within the hour."
            />
          </FormDialogSection>
          {skills.length > 0 && (
            <FormDialogSection title="Or make it from a skill" hint="Its steps become the form’s steps.">
              <div role="radiogroup" aria-label="Skill" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {skills.map((p) => {
                  const on = skill === p.id
                  return (
                    // biome-ignore lint/a11y/useSemanticElements: a card that reads as one choice; a native radio can't hold its layout
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => {
                        setSkill(on ? null : p.id)
                        if (!on) setWords('')
                      }}
                      className={cn(
                        'flex items-start gap-3 rounded-[10px] border p-3 text-start transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        on
                          ? 'border-primary bg-primary/5 ring-1 ring-primary'
                          : 'hover:border-foreground/25 hover:bg-accent/40',
                      )}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background text-foreground">
                        <Workflow className="size-4" />
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate font-medium text-foreground">{p.name}</span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">{p.trigger}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </FormDialogSection>
          )}
        </FormDialogBody>
        <FormDialogFooter>
          <p className="me-auto text-[13px] text-muted-foreground">The AI drafts it. You check it before it’s on.</p>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!ready || add.isPending} onClick={draft}>
            {add.isPending && <Spinner data-icon="inline-start" />}
            {add.isPending ? 'Drafting…' : 'Draft artifact'}
          </Button>
        </FormDialogFooter>
      </FormDialogContent>
    </Dialog>
  )
}
