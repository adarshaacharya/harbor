import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { useAgents } from '@/features/agents/use-agents'
import { openAssistant } from '@/features/assistant/open'
import { routineTemplatesQuery } from '@/lib/api'
import { RoutineForm } from './routine-form'

/** A new automation on its own page, blank or started from a template. Saving opens its page. */
export function NewRoutinePage({
  templateKey,
  agent,
  mode = 'timed',
}: {
  templateKey?: string
  agent?: string
  /** event: made from an agent's Triggers tab, and goes back there. */
  mode?: 'timed' | 'event'
}) {
  const navigate = useNavigate()
  const { data: templates, isPending } = useQuery({ ...routineTemplatesQuery, enabled: Boolean(templateKey) })
  const template = templateKey ? templates?.find((t) => t.key === templateKey) : undefined
  const { nameOf } = useAgents()
  const onAgent = mode === 'event' && agent
  const back = () =>
    onAgent
      ? navigate({ to: '/agents/$agentId', params: { agentId: agent }, search: { tab: 'wakes' } })
      : navigate({ to: '/autopilot', search: templateKey ? { tab: 'templates' } : {} })

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <div className="flex w-full max-w-6xl flex-col gap-6 px-4 pt-4 md:px-7 md:pt-5">
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => void back()}
            className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            {onAgent ? nameOf(agent) : 'Autopilot'}
          </button>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <h1 className="text-xl font-semibold tracking-[-0.015em] text-foreground">
                {template?.name ?? (mode === 'event' ? 'New event' : 'New Autopilot job')}
              </h1>
              <p className="text-muted-foreground">
                {template
                  ? template.description
                  : mode === 'event'
                    ? 'What it does when something happens in your shop.'
                    : 'A job an agent does at set times, in plain words.'}
              </p>
            </div>
            {!template && mode === 'timed' && (
              <button
                type="button"
                onClick={() => openAssistant('Every ')}
                className="flex items-center gap-1.5 text-xs font-medium text-foreground underline-offset-2 hover:underline"
              >
                Or just tell the assistant, e.g. “every Friday at 6pm, tell me what sold slowly”
              </button>
            )}
          </div>
        </div>
        {templateKey && isPending ? (
          <Skeleton className="h-96 rounded-[12px]" />
        ) : (
          <RoutineForm
            key={template?.key ?? 'blank'}
            template={template}
            agent={agent}
            mode={mode}
            onDone={(saved) => navigate({ to: '/autopilot/$routineId', params: { routineId: saved.id } })}
            onCancel={back}
          />
        )}
      </div>
    </div>
  )
}
