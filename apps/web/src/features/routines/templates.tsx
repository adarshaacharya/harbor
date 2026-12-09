import { describeTrigger, ROUTINE_MODES, ROUTINE_TOOLSETS, type RoutineTemplate, routineMode } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download, X } from 'lucide-react'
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
 * Ready-made routines: install one as it is, or adjust it first. Installed ones become ordinary routines the owner can
 * change, switch off or delete.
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
      toast.success(`“${template.name}” uninstalled`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      setUninstalling(null)
    },
    onError: (err) => toast.error(err.message),
  })
  const [preview, setPreview] = useState<Template | null>(null)
  const add = useMutation({
    mutationFn: (template: Template) => createRoutine({ templateKey: template.key }),
    onSuccess: (saved) => {
      toast.success(`“${saved.name}” installed`)
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      setPreview(null)
    },
    onError: (err) => toast.error(err.message),
  })

  const isEvent = (t: Template) => Boolean(t.followUp) || t.trigger.type === 'event'
  const groups =
    mode === 'timed'
      ? [
          {
            title: 'Reports for you',
            hint: 'An agent checks on the shop and tells you what it found.',
            items: templates?.filter((t) => !isEvent(t)),
          },
        ]
      : agent === 'sales'
        ? [
            {
              title: 'Messages to customers',
              hint: 'When something happens with a customer, it messages them in their chat until it is settled.',
              items: templates?.filter((t) => t.followUp),
            },
          ]
        : [
            {
              title: 'Alerts for you',
              hint: 'When something happens, it looks into it and tells you.',
              items: templates?.filter((t) => !t.followUp && t.trigger.type === 'event'),
            },
          ]
  const renderCard = (t: Template) => (
    <article
      key={t.key}
      className="relative flex flex-col gap-3 rounded-[12px] border p-4 transition-colors hover:bg-accent/40"
    >
      <div className="flex items-start justify-between gap-3">
        <TriggerIcon trigger={t.trigger} />
        {canEdit && (
          <InstallButton
            name={t.name}
            installed={Boolean(installed(t))}
            busy={
              (add.isPending && add.variables?.key === t.key) || (remove.isPending && remove.variables?.key === t.key)
            }
            onInstall={() => setPreview(t)}
            onUninstall={() => setUninstalling(t)}
          />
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
      <p className="mt-auto text-xs text-faint-foreground">
        {describeTrigger(t.trigger)} · {ROUTINE_MODES[routineMode(t)]}
      </p>
    </article>
  )

  return (
    <>
      {isPending && (
        <div className="grid gap-3 @min-[640px]/routines:grid-cols-2 @min-[1040px]/routines:grid-cols-3">
          {['a', 'b', 'c', 'd', 'e', 'f'].map((k) => (
            <Skeleton key={k} className="h-36 rounded-[12px]" />
          ))}
        </div>
      )}
      {groups.map(
        (g) =>
          g.items &&
          g.items.length > 0 && (
            <section key={g.title} className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-sm font-semibold text-foreground">{g.title}</h2>
                <p className="text-muted-foreground">{g.hint}</p>
              </div>
              <div className="grid gap-3 @min-[640px]/routines:grid-cols-2 @min-[1040px]/routines:grid-cols-3">
                {g.items.map(renderCard)}
              </div>
            </section>
          ),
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
                        {add.isPending ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" />}
                        Install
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
            <AlertDialogTitle>Uninstall “{uninstalling?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops running and its history and any changes you made to it are removed. You can install it again any
              time. To stop it for a while instead, switch it off on the Automations tab.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => uninstalling && remove.mutate(uninstalling)}
            >
              Uninstall
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Install a template as an automation, or uninstall it again. Pausing lives on the Automations tab. */
function InstallButton({
  name,
  installed,
  busy,
  onInstall,
  onUninstall,
}: {
  name: string
  installed: boolean
  busy: boolean
  onInstall: () => void
  onUninstall: () => void
}) {
  if (!installed) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="relative z-10 h-7"
        disabled={busy}
        onClick={onInstall}
        aria-label={`Install ${name}`}
      >
        {busy ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" />}
        Install
      </Button>
    )
  }
  // Installed reads "✓ Installed"; on hover (or focus) the same button offers Uninstall.
  return (
    <Button
      size="sm"
      variant="outline"
      className="group/install relative z-10 h-7 border-success/40 text-success-foreground hover:border-destructive/40 hover:bg-destructive/8 hover:text-destructive focus-visible:border-destructive/40 focus-visible:text-destructive"
      disabled={busy}
      onClick={onUninstall}
      aria-label={`Uninstall ${name}`}
    >
      {busy ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <>
          <Check data-icon="inline-start" className="group-hover/install:hidden group-focus-visible/install:hidden" />
          <X data-icon="inline-start" className="hidden group-hover/install:block group-focus-visible/install:block" />
        </>
      )}
      <span className="group-hover/install:hidden group-focus-visible/install:hidden">Installed</span>
      <span className="hidden group-hover/install:inline group-focus-visible/install:inline">Uninstall</span>
    </Button>
  )
}
