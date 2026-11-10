import type { AssistantJob } from '@omni/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, CircleAlert, CircleCheck, CircleSlash, LoaderCircle, RotateCcw, Square } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { fetchAssistantJobs, stopAssistantJob } from '@/lib/api'
import { cn } from '@/lib/utils'
import { SharedFile } from './files'

/** Sandbox steps in words; the assistant's own tools come with its labels. */
const STEP_WORDS: Record<string, string> = {
  mastra_workspace_execute_command: 'Running a script',
  mastra_workspace_write_file: 'Writing a file',
  mastra_workspace_read_file: 'Reading a file',
  task_write: 'Planning its steps',
  task_update: 'Ticking off a step',
  report_job: 'Writing its report',
}

const ENDED = new Set(['background-task-completed', 'background-task-failed', 'background-task-cancelled'])

/**
 * Mastra's live events for a chat's background jobs, over server-sent events, while `enabled`. A custom hook, so the
 * subscription follows the chat id.
 */
function useJobEvents(
  chatId: string,
  enabled: boolean,
  on: { job: (type: string) => void; step: (step: { toolCallId: string; tool: string; stepId?: string }) => void },
) {
  const onJob = useEffectEvent((type: string) => on.job(type))
  const onStep = useEffectEvent((data: string) => on.step(JSON.parse(data)))
  useEffect(() => {
    if (!enabled) return
    const events = new EventSource(`/api/ai/assistant/chats/${chatId}/jobs/stream`)
    events.addEventListener('job', (e) => onJob((e as MessageEvent<string>).data))
    events.addEventListener('step', (e) => onStep((e as MessageEvent<string>).data))
    return () => events.close()
  }, [chatId, enabled])
}

/** A job's card data: the job (once listed) and the steps it took while this chat was open. */
export type JobView = { toolCallId: string; job: AssistantJob | undefined; steps: string[] }

/** The chat's jobs, and what the owner can do with them, for the cards and the running pill. */
export type ChatJobs = {
  byCall: Map<string, JobView>
  running: JobView[]
  /** The jobs' own steps, which Mastra keeps in the chat too: the chat leaves them to the job cards. */
  stepIds: Set<string>
  stop: (jobId: string) => void
  runAgain: (title: string) => void
}

const isRunning = (view: JobView) => {
  const status = view.job?.status ?? 'pending'
  return status === 'pending' || status === 'running' || status === 'suspended'
}

/**
 * The background jobs the assistant handed off from this chat, kept up to date while any is running. `ended` runs
 * when one finishes, fails or is stopped (the assistant then writes its summary into the chat).
 */
export function useAssistantJobs(
  chatId: string,
  hasJobs: boolean,
  on: { ended: () => void; runAgain: (title: string) => void },
): ChatJobs {
  const queryClient = useQueryClient()
  const queryKey = ['assistant-jobs', chatId]
  const { data: jobs = [] } = useQuery({ queryKey, queryFn: () => fetchAssistantJobs(chatId), enabled: hasJobs })
  const [steps, setSteps] = useState<Record<string, string[]>>({})
  const [liveStepIds, setLiveStepIds] = useState<string[]>([])
  useJobEvents(chatId, hasJobs, {
    job: (type) => {
      void queryClient.invalidateQueries({ queryKey })
      if (ENDED.has(type)) on.ended()
    },
    step: ({ toolCallId, tool, stepId }) => {
      setSteps((s) => ({ ...s, [toolCallId]: [...(s[toolCallId] ?? []), tool] }))
      if (stepId) setLiveStepIds((ids) => [...ids, stepId])
    },
  })
  const byCall = new Map<string, JobView>(
    jobs.map((j) => [j.toolCallId, { toolCallId: j.toolCallId, job: j, steps: steps[j.toolCallId] ?? [] }]),
  )
  for (const [toolCallId, taken] of Object.entries(steps)) {
    if (!byCall.has(toolCallId)) byCall.set(toolCallId, { toolCallId, job: undefined, steps: taken })
  }
  return {
    byCall,
    running: [...byCall.values()].filter(isRunning),
    stepIds: new Set([...liveStepIds, ...jobs.flatMap((j) => j.stepIds)]),
    stop: (jobId) =>
      void stopAssistantJob(chatId, jobId).finally(() => void queryClient.invalidateQueries({ queryKey })),
    runAgain: on.runAgain,
  }
}

const took = (from: string | null | undefined, to: string | null | undefined) => {
  if (!from) return null
  const ms = (to ? Date.parse(to) : Date.now()) - Date.parse(from)
  const m = Math.round(ms / 60_000)
  return m < 1 ? 'under a minute' : `${m} min`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * One background job in the chat, as its own card: its name, how it's going (the latest step, live), its result and
 * files when done, and Stop or Run again. Built like the approval and plan cards.
 */
export function JobCard({
  view,
  label,
  labels,
  jobs,
}: {
  view: JobView
  label: string
  /** Tool names in words ("Looked up orders"), for its steps. */
  labels: Record<string, string>
  jobs: ChatJobs
}) {
  const { job, steps } = view
  const status = job?.status ?? 'pending'
  const running = isRunning(view)
  const done = status === 'completed'
  const failed = status === 'failed' || status === 'timed_out'
  const time = took(job?.startedAt, job?.endedAt)
  const stepCount = Math.max(steps.length, job?.steps ?? 0)
  const latest = steps.at(-1)
  const title = job?.job || label
  const line = running
    ? [
        latest ? (labels[latest] ?? STEP_WORDS[latest] ?? 'Working') : 'Starting',
        stepCount ? plural(stepCount, 'step') : null,
        time,
      ]
        .filter(Boolean)
        .join(' · ')
    : job?.result
  return (
    <div
      id={`job-${view.toolCallId}`}
      className="flex scroll-mt-4 flex-col gap-2.5 rounded-xl border bg-card p-3 text-[13px]"
    >
      <div className="flex items-center gap-2">
        <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          {running ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : done ? (
            <CircleCheck className="size-4 text-success" />
          ) : failed ? (
            <CircleAlert className="size-4 text-destructive" />
          ) : (
            <CircleSlash className="size-4" />
          )}
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate font-medium text-foreground',
            running && 'shimmer [--shimmer-color:var(--foreground)]',
          )}
        >
          {title}
        </span>
        <StatusChip
          status={
            running
              ? 'running'
              : done
                ? 'done'
                : failed
                  ? 'stopped'
                  : status === 'not_started'
                    ? 'not_started'
                    : 'interrupted'
          }
        />
        {!running && time && <span className="shrink-0 text-xs text-muted-foreground">{time}</span>}
      </div>
      {line && <p className="ms-6 text-muted-foreground">{line}</p>}
      {done && job && job.files.length > 0 && (
        <div className="ms-6 flex flex-col gap-1.5">
          {job.files.map((f) => (
            <SharedFile key={f.url} file={f} />
          ))}
        </div>
      )}
      {running && job && (
        <div className="ms-6">
          <Button size="xs" variant="outline" onClick={() => jobs.stop(job.id)}>
            <Square />
            Stop
          </Button>
        </div>
      )}
      {!running && !done && job && status !== 'not_started' && (
        <div className="ms-6">
          <Button size="xs" variant="outline" onClick={() => jobs.runAgain(title)}>
            <RotateCcw />
            Run again
          </Button>
        </div>
      )}
      {done && job?.report && (
        <Collapsible className="ms-6">
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            Details{stepCount ? ` · ${plural(stepCount, 'step')}` : ''}
            <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p className="mt-2 whitespace-pre-wrap border-s ps-3 leading-relaxed text-muted-foreground">{job.report}</p>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}

// Only a problem is red: running is calm grey with a pulsing dot in the app's colour.
const CHIP = {
  running: { label: 'Running', tone: 'bg-muted text-foreground', dot: 'bg-primary animate-pulse' },
  done: { label: 'Done', tone: 'bg-success/12 text-success-foreground', dot: 'bg-current' },
  stopped: { label: 'Stopped', tone: 'bg-destructive/10 text-destructive', dot: 'bg-current' },
  not_started: { label: 'Not started', tone: 'bg-muted text-muted-foreground', dot: 'bg-current' },
  interrupted: { label: 'Interrupted', tone: 'bg-muted text-muted-foreground', dot: 'bg-current' },
} as const

/** A job's state as a soft coloured chip with a dot (pulsing while it runs). */
function StatusChip({ status }: { status: keyof typeof CHIP }) {
  const chip = CHIP[status]
  return (
    <Badge variant="outline" className={cn('shrink-0 gap-1.5 border-transparent font-normal', chip.tone)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', chip.dot)} />
      {chip.label}
    </Badge>
  )
}

/** Above the message box while jobs run: always in view, and it jumps to the job's card. */
export function RunningJobs({ jobs }: { jobs: ChatJobs }) {
  const first = jobs.running[0]
  if (!first) return null
  const others = jobs.running.length - 1
  return (
    <button
      type="button"
      onClick={() => document.getElementById(`job-${first.toolCallId}`)?.scrollIntoView({ behavior: 'smooth' })}
      className="mb-2 flex w-fit max-w-full items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
    >
      <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
      <span className="truncate">
        {jobs.running.length === 1 ? '1 job running' : `${jobs.running.length} jobs running`} ·{' '}
        {first.job?.job ?? 'Background job'}
        {others > 0 ? ` and ${others} more` : ''}
      </span>
    </button>
  )
}
