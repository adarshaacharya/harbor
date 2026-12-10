import { describeTrigger, ROUTINE_MODES, ROUTINE_TOOLSETS, type RoutineTemplate, routineMode } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAbility } from '@/hooks/use-ability'
import { createRoutine, deleteRoutine, routinesQuery, routineTemplatesQuery } from '@/lib/api'
import { CARD_GRID, Dot, isTimed, RoutineCard } from './card'
import { describeFollowUp } from './describe'
import { TriggerIcon } from './trigger-icon'

type Template = RoutineTemplate & { added: boolean }

const NOTIFY = {
  needed: 'Only when something needs you',
  always: 'Every time',
  never: 'Never, it just keeps a history',
} as const
const CHANNEL = { inbox: 'Notifications', telegram: 'Telegram', email: 'Email' } as const

/**
 * Prebuilt routines as cards, the same shape as the shop's own: add one as it is, or adjust it first. Added ones
 * become ordinary routines the owner can change, switch off or remove.
 */
export function TemplateGallery({
  onCustomize,
  onOpenAdded,
  mode = 'timed',
  agent,
}: {
  onCustomize: (template: RoutineTemplate) => void
  onOpenAdded: (templateKey: string) => void
  /** timed: routines at set times. event: what an agent can react to (the sales agent's message customers). */
  mode?: 'timed' | 'event'
  agent?: string
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: templates, isPending } = useQuery(routineTemplatesQuery)
  const { data: routines = [] } = useQuery(routinesQuery)
  const installed = (t: Template) => routines.find((r) => r.templateKey === t.key)
  const [uninstalling, setUninstalling] = useState<Template | null>(null)
  const remove = useMutation({
    mutationFn: async (template: Template) => {
      const routine = installed(template)
      if (routine) await deleteRoutine(routine.id)
    },
    onSuccess: (_, template) => {
      toast.success(`Removed ${template.name}`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      setUninstalling(null)
    },
    onError: (err) => toast.error(err.message),
  })
  const [preview, setPreview] = useState<Template | null>(null)
  const add = useMutation({
    mutationFn: (template: Template) => createRoutine({ templateKey: template.key }),
    onSuccess: (saved) => {
      toast.success(`${saved.name} added to your routines`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      setPreview(null)
    },
    onError: (err) => toast.error(err.message),
  })

  const shown = (templates ?? []).filter((t) =>
    mode === 'timed' ? isTimed(t) : agent === 'sales' ? Boolean(t.followUp) : !t.followUp && t.trigger.type === 'event',
  )
  const busy = (t: Template) =>
    (add.isPending && add.variables?.key === t.key) || (remove.isPending && remove.variables?.key === t.key)

  return (
    <>
      {isPending ? (
        <Skeleton className="h-40 rounded-[10px]" />
      ) : (
        <ul aria-label="Prebuilt routines" className={CARD_GRID}>
          {shown.map((t) => (
            <RoutineCard
              key={t.key}
              icon={<TriggerIcon trigger={t.trigger} size="lg" />}
              name={t.name}
              does={t.description}
              when={describeTrigger(t.trigger)}
              onOpen={() => setPreview(t)}
              status={
                installed(t) ? (
                  <Dot tone="on">{`Added · ${ROUTINE_MODES[routineMode(t)]}`}</Dot>
                ) : (
                  <span className="truncate">{ROUTINE_MODES[routineMode(t)]}</span>
                )
              }
              action={
                canEdit &&
                (installed(t) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    disabled={busy(t)}
                    onClick={() => setUninstalling(t)}
                    aria-label={`Remove ${t.name}`}
                  >
                    {busy(t) && <Spinner data-icon="inline-start" />}
                    Remove
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy(t)}
                    onClick={() => setPreview(t)}
                    aria-label={`Add ${t.name}`}
                  >
                    {busy(t) ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
                    Add
                  </Button>
                ))
              }
            />
          ))}
        </ul>
      )}
      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto text-[13px] sm:max-w-lg">
          {preview && (
            <>
              <DialogHeader>
                <TriggerIcon trigger={preview.trigger} className="mb-1 size-10 [&_svg]:size-5" />
                <DialogTitle>{preview.name}</DialogTitle>
                <DialogDescription>{preview.description}</DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-2.5">
                <dt className="text-muted-foreground">When</dt>
                <dd className="text-foreground">{describeTrigger(preview.trigger)}</dd>
                {preview.followUp ? (
                  <>
                    <dt className="text-muted-foreground">Messages</dt>
                    <dd className="flex flex-col gap-0.5 text-foreground">
                      {describeFollowUp(preview.followUp, preview.trigger).map((line) => (
                        <span key={line}>{line}</span>
                      ))}
                    </dd>
                    <dt className="text-muted-foreground">Tells you</dt>
                    <dd className="text-foreground">
                      {preview.notify === 'never' ? 'Never' : 'When it needs a teammate'}
                    </dd>
                  </>
                ) : (
                  <>
                    <dt className="text-muted-foreground">It may</dt>
                    <dd className="flex flex-col gap-0.5 text-foreground">
                      {preview.toolsets.length === 0 && <span>Only report to you</span>}
                      {preview.toolsets.map((s) => (
                        <span key={s}>{ROUTINE_TOOLSETS[s]}</span>
                      ))}
                    </dd>
                    <dt className="text-muted-foreground">Tells you</dt>
                    <dd className="text-foreground">
                      {NOTIFY[preview.notify]}
                      {preview.notify !== 'never' && `, by ${preview.channels.map((c) => CHANNEL[c]).join(' and ')}`}
                    </dd>
                  </>
                )}
              </dl>
              <section className="flex flex-col gap-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {preview.followUp ? 'What the AI gets done with the customer' : 'What the AI is told'}
                </h3>
                <p className="max-h-52 overflow-y-auto rounded-[10px] bg-muted/60 px-3 py-2.5 text-pretty whitespace-pre-wrap text-foreground">
                  {preview.instructions}
                </p>
              </section>
              <DialogFooter>
                {preview.added ? (
                  <Button
                    onClick={() => {
                      setPreview(null)
                      onOpenAdded(preview.key)
                    }}
                  >
                    Open routine
                  </Button>
                ) : (
                  canEdit && (
                    <>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setPreview(null)
                          onCustomize(preview)
                        }}
                      >
                        Adjust first
                      </Button>
                      <Button disabled={add.isPending} onClick={() => add.mutate(preview)}>
                        {add.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
                        Add
                      </Button>
                    </>
                  )
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={uninstalling !== null} onOpenChange={(open) => !open && setUninstalling(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {uninstalling?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops running, and its runs and your changes to it go too. You can add it again any time. To pause it
              instead, switch it off on its card.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => uninstalling && remove.mutate(uninstalling)}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
