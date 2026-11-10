import type { AssistantJob } from '@omni/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, CircleCheck, CircleSlash, LoaderCircle } from 'lucide-react'
import { useEffect, useEffectEvent } from 'react'
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { fetchAssistantJobs } from '@/lib/api'

const ENDED = new Set(['background-task-completed', 'background-task-failed', 'background-task-cancelled'])

/**
 * Mastra's live events for a chat's background jobs, over server-sent events, while `enabled`. A custom hook, so the
 * subscription follows the chat id.
 */
function useJobEvents(chatId: string, enabled: boolean, onEvent: (type: string) => void) {
  const handle = useEffectEvent((type: string) => onEvent(type))
  useEffect(() => {
    if (!enabled) return
    const events = new EventSource(`/api/ai/assistant/chats/${chatId}/jobs/stream`)
    events.addEventListener('job', (e) => handle((e as MessageEvent<string>).data))
    return () => events.close()
  }, [chatId, enabled])
}

/**
 * The background jobs the assistant handed off from this chat, kept up to date while any is running. `onEnded` runs
 * when one finishes, fails or is stopped (the assistant then writes its summary into the chat).
 */
export function useAssistantJobs(chatId: string, hasJobs: boolean, onEnded: () => void) {
  const queryClient = useQueryClient()
  const queryKey = ['assistant-jobs', chatId]
  const { data: jobs = [] } = useQuery({ queryKey, queryFn: () => fetchAssistantJobs(chatId), enabled: hasJobs })
  useJobEvents(chatId, hasJobs, (type) => {
    void queryClient.invalidateQueries({ queryKey })
    if (ENDED.has(type)) onEnded()
  })
  return new Map(jobs.map((j) => [j.toolCallId, j]))
}

const minutes = (from: string | null, to: string | null) => {
  if (!from) return null
  const ms = (to ? Date.parse(to) : Date.now()) - Date.parse(from)
  const m = Math.round(ms / 60_000)
  return m < 1 ? 'under a minute' : `${m} min`
}

/** One background job in the chat: what it is, how it's going, and its report when done (the Subagent pattern). */
export function JobRow({ job, label }: { job: AssistantJob | undefined; label: string }) {
  const status = job?.status ?? 'pending'
  const running = status === 'pending' || status === 'running' || status === 'suspended'
  const failed = status === 'failed' || status === 'timed_out'
  const took = minutes(job?.startedAt ?? null, job?.endedAt ?? null)
  const state = running
    ? `Working in the background${took ? ` · ${took}` : ''}`
    : failed
      ? 'Stopped'
      : status === 'cancelled'
        ? 'Interrupted'
        : `Done${took ? ` in ${took}` : ''}`
  return (
    <TraceCollapsible defaultOpen={false}>
      <TraceCollapsibleTrigger>
        <TraceLine status={failed ? 'error' : running ? 'running' : undefined}>
          <TraceIcon>
            {running ? (
              <LoaderCircle className="animate-spin" />
            ) : failed ? (
              <CircleAlert />
            ) : status === 'cancelled' ? (
              <CircleSlash />
            ) : (
              <CircleCheck />
            )}
          </TraceIcon>
          <TraceTitle className="whitespace-normal">{job?.job || label}</TraceTitle>
          <TraceDescription>{state}</TraceDescription>
        </TraceLine>
      </TraceCollapsibleTrigger>
      {job?.report && (
        <TraceCollapsibleContent>
          <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-muted-foreground">{job.report}</p>
        </TraceCollapsibleContent>
      )}
    </TraceCollapsible>
  )
}
