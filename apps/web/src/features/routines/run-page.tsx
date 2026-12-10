import { describeTrigger, formatUsd } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { differenceInSeconds } from 'date-fns'
import { Bot, ChevronDown, CircleCheck, CircleX, MessageSquare, Square, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
import { Rich } from '@/components/rich-text'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAgents } from '@/features/agents/use-agents'
import { openAssistant } from '@/features/assistant/open'
import { ExplainSheet } from '@/features/inbox/explain-sheet'
import { useAbility } from '@/hooks/use-ability'
import {
  addRunbookNote,
  explainRoutineRunQuery,
  markRoutineRunSeen,
  needsQuery,
  routineRunQuery,
  routinesQuery,
  stopRoutineRun,
  tasksQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { OUTCOME } from './outcome'
import { RUN_STATUS, STUCK, shownStatus, when } from './routine-page'
import { inOwnerWords, TOOL_WORDS } from './tool-words'

const SOURCE = { schedule: 'On schedule', event: 'When it happened', manual: 'You ran it' } as const

/**
 * One routine run, read like a chat: what started it and the runbook it got, what the agent did (its steps
 * folded), its report, and a note for next time that goes into the runbook. Stop ends a
 * run that's still going.
 */
export function RunPage({ runId }: { runId: string }) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const canEdit = useAbility().can('update', 'Workspace')
  const { nameOf } = useAgents()
  const { data, isPending } = useQuery(routineRunQuery(runId))
  const { data: routines } = useQuery(routinesQuery)
  const run = data?.run
  const routine = routines?.find((r) => r.id === data?.routineId)
  // A run that died on the way shows as stuck, not as working.
  const shown = run ? shownStatus(run) : null
  const running = shown === 'running'
  const { data: explained } = useQuery({
    ...explainRoutineRunQuery(runId),
    enabled: Boolean(run?.hasTrace) && !running,
  })
  const [why, setWhy] = useState(false)
  const [steps, setSteps] = useState(false)
  const [note, setNote] = useState('')
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['routines'] })
  // Opened: it no longer waits on Home or says "Needs you" in the routine's runs.
  const unseen = run && !run.seen && run.outcome !== null
  useEffect(() => {
    if (!unseen) return
    void markRoutineRunSeen(runId).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['routines'] })
      void queryClient.invalidateQueries({ queryKey: needsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: tasksQuery.queryKey })
    })
  }, [unseen, runId, queryClient])
  const stop = useMutation({
    mutationFn: () => stopRoutineRun(runId),
    onSuccess: () => {
      toast.success('Stopping…')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })
  const addNote = useMutation({
    mutationFn: () => addRunbookNote(data?.routineId ?? '', note),
    onSuccess: () => {
      setNote('')
      toast.success('Added to the runbook. It reads this on every run.')
      refresh()
    },
    onError: (err) => toast.error(err.message),
  })

  if (isPending) return <Skeleton className="m-7 h-96 max-w-3xl rounded-xl" />
  if (!run || !routine)
    return (
      <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">This run is gone.</div>
    )

  const agentKey = routine.followUp ? 'sales' : routine.agentKey
  const agent = nameOf(agentKey)
  // How it went when it has an outcome; otherwise whether it's running, skipped and so on.
  const status = run.outcome ? OUTCOME[run.outcome] : RUN_STATUS[shown ?? run.status]
  const took = run.finishedAt ? differenceInSeconds(new Date(run.finishedAt), new Date(run.startedAt)) : null
  const tools = explained?.steps.filter((s) => s.kind === 'tool') ?? []

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title={`Run · ${when(run.startedAt)}`}
        back={{ to: '/routines/$routineId', params: { routineId: routine.id }, label: routine.name }}
      />
      <div className="flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-16 md:px-6 md:pt-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="min-w-0 flex-[1_1_200px] text-xl font-semibold tracking-[-0.015em] text-foreground">
              Run · {when(run.startedAt)}
            </h1>
            <Badge variant={status.tone}>{run.stopping && running ? 'Stopping' : status.label}</Badge>
            {!running && (run.report || run.error) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openAssistant(
                    `About the “${routine.name}” run (${when(run.startedAt)}), which said:\n\n${(run.report || run.error || '').slice(0, 1500)}\n\n`,
                    routine.followUp ? undefined : routine.agentKey,
                  )
                }
              >
                <MessageSquare data-icon="inline-start" />
                Ask about this
              </Button>
            )}
            {running && canEdit && (
              <Button
                size="sm"
                variant="outline"
                disabled={stop.isPending || run.stopping}
                onClick={() => stop.mutate()}
              >
                <Square data-icon="inline-start" />
                Stop
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {SOURCE[run.source]}
            {took !== null && ` · took ${took < 60 ? `${took}s` : `${Math.round(took / 60)} min`}`}
            {run.cost !== null && ` · ${formatUsd(run.cost)}`}
          </p>
        </div>

        <ol className="flex flex-col gap-5">
          {/* What started it, and the runbook it was given. */}
          <li className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Zap className="size-3.5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Routine · {run.source === 'manual' ? 'run by you' : describeTrigger(routine.trigger)}
              </span>
              <Collapsed text={inOwnerWords(routine.instructions)} />
            </div>
          </li>

          {/* The agent: its steps, folded, then its report. */}
          <li className="flex gap-3">
            <AgentAvatar agentKey={agentKey} className="size-7 rounded-[7px]" working={running} />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <span className="text-xs font-medium text-foreground">{agent}</span>
              {running ? (
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Spinner className="size-3.5" />
                  {run.stopping ? 'Stopping…' : 'Working…'}
                </span>
              ) : (
                <>
                  {tools.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSteps((v) => !v)}
                        className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <Bot className="size-3.5" />
                        Worked {took !== null && `for ${took < 60 ? `${took}s` : `${Math.round(took / 60)} min`} · `}
                        used {tools.length} {tools.length === 1 ? 'tool' : 'tools'}
                        <ChevronDown className={cn('size-3.5 transition-transform', steps && 'rotate-180')} />
                      </button>
                      {steps && (
                        <ul className="flex flex-col gap-1 border-s ps-3">
                          {tools.map((t, i) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: steps never reorder
                            <li key={i} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              {t.kind === 'tool' && t.ok ? (
                                <CircleCheck className="size-3.5 text-success" />
                              ) : (
                                <CircleX className="size-3.5 text-destructive" />
                              )}
                              {t.kind === 'tool' && (TOOL_WORDS[t.tool] ?? t.label)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  <div
                    className={cn(
                      'rounded-xl border px-4 py-3 text-pretty text-[14px] leading-relaxed',
                      (run.error && !run.report) || shown === 'stuck' ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {shown === 'stuck' ? (
                      STUCK
                    ) : run.report || run.error ? (
                      <Rich text={run.report || run.error || ''} onLink={(href) => void router.navigate({ href })} />
                    ) : (
                      <span className="text-muted-foreground">Nothing to report this time.</span>
                    )}
                  </div>
                  {run.actions.length > 0 && (
                    <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {run.actions.map((a) => (
                        <li key={`${a.kind}-${a.detail}`}>• {a.detail}</li>
                      ))}
                    </ul>
                  )}
                  <div className="flex items-center gap-1">
                    {run.hasTrace && (
                      <button
                        type="button"
                        onClick={() => setWhy(true)}
                        className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        Why?
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </li>
        </ol>

        {canEdit && !running && (
          <form
            className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (note.trim().length >= 3) addNote.mutate()
            }}
          >
            <label htmlFor="run-note" className="text-xs font-medium text-muted-foreground">
              For next time
            </label>
            <div className="flex gap-2">
              <Input
                id="run-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Group items by supplier, and skip ones on order already"
                className="bg-background"
                maxLength={500}
              />
              <Button type="submit" disabled={note.trim().length < 3 || addNote.isPending}>
                Add to runbook
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Goes under “Notes from you” in the runbook; every run reads it.
            </p>
          </form>
        )}
      </div>
      <ExplainSheet messageId={null} routineRunId={why ? run.id : null} onClose={() => setWhy(false)} />
    </div>
  )
}

/** Long text folded to a few lines, with Show all. */
function Collapsed({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 240
  return (
    <div className="flex flex-col gap-1">
      <div
        className={cn(
          'rounded-xl bg-muted/40 px-4 py-3 text-pretty text-foreground',
          // Folded to a few lines (lists and paragraphs inside, so a height cap rather than line-clamp).
          long && !open && 'max-h-28 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]',
        )}
      >
        <Rich text={text} onLink={() => undefined} />
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {open ? 'Show less' : 'Show the runbook'}
          <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
        </button>
      )}
    </div>
  )
}
