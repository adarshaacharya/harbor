import { describeTrigger, ROUTINE_TOOLSETS, type RoutineTemplate } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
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
import { createRoutine, routineTemplatesQuery } from '@/lib/api'
import { TriggerIcon } from './trigger-icon'

type Template = RoutineTemplate & { added: boolean }

const NOTIFY = {
  needed: 'Only when something needs you',
  always: 'Every time',
  never: 'Never, it just keeps a history',
} as const
const CHANNEL = { inbox: 'Notifications', telegram: 'Telegram' } as const

/**
 * Ready-made routines: add one as it is, or adjust it first. Added ones become ordinary routines the owner can
 * change, switch off or delete.
 */
export function TemplateGallery({
  onCustomize,
  onOpenAdded,
}: {
  onCustomize: (template: RoutineTemplate) => void
  onOpenAdded: (templateKey: string) => void
}) {
  const queryClient = useQueryClient()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: templates, isPending } = useQuery(routineTemplatesQuery)
  const [preview, setPreview] = useState<Template | null>(null)
  const add = useMutation({
    mutationFn: (template: Template) => createRoutine({ templateKey: template.key }),
    onSuccess: (saved) => {
      toast.success(`“${saved.name}” added and on`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      setPreview(null)
    },
    onError: (err) => toast.error(err.message),
  })

  return (
    <>
      <div className="grid gap-3 @min-[640px]/autopilot:grid-cols-2 @min-[1040px]/autopilot:grid-cols-3">
        {isPending && ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => <Skeleton key={k} className="h-36 rounded-[12px]" />)}
        {templates?.map((t) => (
          <article
            key={t.key}
            className="relative flex flex-col gap-3 rounded-[12px] border p-4 transition-colors hover:bg-accent/40"
          >
            <div className="flex items-start justify-between gap-3">
              <TriggerIcon trigger={t.trigger} />
              {t.added ? (
                <span className="flex h-7 items-center gap-1 text-xs text-muted-foreground">
                  <Check className="size-3.5" />
                  Added
                </span>
              ) : (
                canEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="relative z-10 h-7"
                    disabled={add.isPending}
                    onClick={() => add.mutate(t)}
                    aria-label={`Add ${t.name}`}
                  >
                    {add.isPending && add.variables?.key === t.key ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <Plus data-icon="inline-start" />
                    )}
                    Add
                  </Button>
                )
              )}
            </div>
            <div className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => setPreview(t)}
                className="text-start font-medium text-foreground after:absolute after:inset-0 after:rounded-[12px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {t.name}
              </button>
              <p className="line-clamp-2 text-pretty text-muted-foreground">{t.description}</p>
            </div>
            <p className="mt-auto text-xs text-faint-foreground">{describeTrigger(t.trigger)}</p>
          </article>
        ))}
      </div>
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
              </dl>
              <section className="flex flex-col gap-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">What the AI is told</h3>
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
                        {add.isPending && <Spinner data-icon="inline-start" />}
                        Add routine
                      </Button>
                    </>
                  )
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
