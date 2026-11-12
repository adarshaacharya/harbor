import { withoutPreparedId } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link, useRouter } from '@tanstack/react-router'
import { ArrowUpRight, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { StatusPill, type WorkStatus } from '@/components/agents/status-pill'
import { Rich } from '@/components/rich-text'
import { useAgents } from '@/features/agents/use-agents'
import { tasksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { ToolPart } from './chat-parts'

/** Mastra names a hand-off to a team member `agent-team_<key>` (see agents/specialists.ts on the server). */
export const TEAM_TOOL_PREFIX = 'agent-team_'
const teamKey = (key: string) => key.replace(/[^a-z0-9]/gi, '_')

/** A hand-off sent to the background answers at once with Mastra's placeholder, naming its task. */
export const backgroundTaskOf = (part: ToolPart) =>
  typeof part.output === 'string' && part.output.includes('running in the background')
    ? /Task ID: ([\w-]+)/.exec(part.output)?.[1]
    : undefined

const statusOf = (part: ToolPart): WorkStatus => {
  const state = (part as { state?: string }).state
  if (state === 'output-available') return 'done'
  if (state === 'output-error' || state === 'output-denied') return 'stopped'
  if (state === 'approval-requested') return 'needs'
  return 'running'
}

/**
 * A task the operations agent handed to someone on its team (Marketing, Stock, Money…), as one card in the chat:
 * who took it, what it's doing, and its answer once done (the operations agent sums it up below).
 */
export function TeamCard({ part, name }: { part: ToolPart; name: string }) {
  const { agents } = useAgents()
  const key = name.slice(TEAM_TOOL_PREFIX.length)
  const agent = agents.find((a) => teamKey(a.id) === key)
  const agentName = agent?.name ?? key.replaceAll('_', ' ')
  // Sent to the background, it's a task on Tasks (found by its hand-off), and the card follows it there: working,
  // needs you, done. Inline hand-offs aren't tasks, so they follow the chat's tool call.
  const { data: tasks } = useQuery(tasksQuery)
  const background = tasks?.find((t) => t.kind === 'team' && t.toolCallId === part.toolCallId)
  const taskId = background?.jobId ?? backgroundTaskOf(part)
  const ended = (part as { state?: string }).state === 'output-available'
  const status: WorkStatus = background && !ended ? background.status : statusOf(part)
  const task =
    String((part.input as { prompt?: string } | undefined)?.prompt ?? '')
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  const answer = withoutPreparedId(String((part.output as { text?: string } | undefined)?.text ?? ''))
  const [open, setOpen] = useState(false)
  const router = useRouter()
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-3 text-[13px]">
      <div className="flex items-center gap-2">
        <AgentAvatar agentKey={agent?.id ?? key} name={agentName} size="sm" working={status === 'running'} />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{agentName}</span>
        <StatusPill status={status} />
      </div>
      {taskId && !ended && (
        <Link
          to="/tasks"
          search={{ task: `job:${taskId}` }}
          className="ms-7 flex w-fit items-center gap-1 text-xs font-medium text-foreground hover:text-primary"
        >
          {status === 'needs' ? 'Answer it on Tasks' : 'Working in the background · open on Tasks'}
          <ArrowUpRight className="size-3.5" />
        </Link>
      )}
      {status === 'running' ? (
        <p className="ms-7 truncate text-muted-foreground">
          <span className="shimmer [--shimmer-color:var(--foreground)]">{task || 'Working on it'}</span>
        </p>
      ) : answer ? (
        <div className="ms-7 flex items-start gap-1 text-muted-foreground">
          <div className={cn('min-w-0 flex-1 leading-relaxed', !open && 'max-h-11 overflow-hidden')}>
            <Rich text={answer} onLink={(href) => void router.history.push(href)} />
          </div>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-label={open ? 'Show less' : 'Show all'}
            className="mt-0.5 shrink-0 rounded hover:text-foreground"
          >
            <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          </button>
        </div>
      ) : (
        task && <p className="ms-7 truncate text-muted-foreground">{task}</p>
      )}
    </div>
  )
}
