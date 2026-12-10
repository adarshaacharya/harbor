import { type AgentSummary, describeTrigger, type RoutineItem } from '@harbor/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronDown, Lock, MessageSquareText, Plus, Send } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { AiModeLabel } from '@/features/ai-switch'
import { channelMeta } from '@/features/inbox/channel'
import { TemplateGallery } from '@/features/routines/templates'
import { TriggerIcon } from '@/features/routines/trigger-icon'
import { useAbility } from '@/hooks/use-ability'
import { aiSettingsQuery, inboxesQuery, routinesQuery, updateRoutine } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Set in the app's code, so it can't be changed here. */
export function BuiltIn() {
  return (
    <span
      title="Part of how the app works"
      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
    >
      <Lock className="size-3" />
      Built in
    </span>
  )
}

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border">{children}</ul>
    </section>
  )
}

function Row({ icon, title, detail, end }: { icon: ReactNode; title: ReactNode; detail?: ReactNode; end?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      {icon}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-foreground">{title}</span>
        {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      {end}
    </li>
  )
}

const iconBox = 'flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground'

/** What wakes an agent: customer messages for the sales agent; asking it, and its routines, for the others. */
export function WakesOn({ agent }: { agent: AgentSummary }) {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {agent.kind === 'customer' ? <CustomerMessages /> : <TeamTriggers agent={agent} />}
      <Events agent={agent} />
      {agent.kind === 'owner' && <TimedJobs agent={agent} />}
    </div>
  )
}

function CustomerMessages() {
  const { data: inboxes, isPending } = useQuery(inboxesQuery)
  const { data: ai } = useQuery(aiSettingsQuery)
  const paused = ai ? !ai.enabled : false
  if (isPending || !inboxes) return <Skeleton className="h-40 rounded-xl" />
  return (
    <Group
      title="A customer writes"
      action={
        <Link to="/settings/channels" className="text-xs font-medium text-primary hover:underline">
          Add a channel →
        </Link>
      }
    >
      {inboxes.length === 0 && (
        <li className="px-4 py-6 text-center text-muted-foreground">
          No channels yet. Connect one so customers can write.
        </li>
      )}
      {inboxes.map((inbox) => {
        const meta = channelMeta[inbox.channel]
        return (
          <Row
            key={inbox.id}
            icon={
              <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', meta.className)}>
                <meta.icon className="size-4" strokeWidth={2.2} />
              </span>
            }
            title={meta.label}
            detail={inbox.name || inbox.externalAccountId}
            end={<AiModeLabel inbox={inbox} paused={paused} />}
          />
        )
      })}
    </Group>
  )
}

function TeamTriggers({ agent }: { agent: AgentSummary }) {
  return (
    <Group title="When you ask">
      <Row
        icon={
          <span className={iconBox}>
            <MessageSquareText className="size-4" />
          </span>
        }
        title="Chat in Ask"
        detail="The Ask button at the top, or Chat on this page"
        end={<BuiltIn />}
      />
      {agent.id === 'assistant' && (
        <Row
          icon={
            <span className={iconBox}>
              <Send className="size-4" />
            </span>
          }
          title="Telegram"
          detail="Message the shop's bot"
          end={
            <Link to="/settings/telegram" className="text-xs font-medium text-primary hover:underline">
              Set up →
            </Link>
          }
        />
      )}
    </Group>
  )
}

function JobRow({ job, canEdit }: { job: RoutineItem; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => updateRoutine(job.id, { enabled }),
    onSuccess: (_, enabled) => {
      void queryClient.invalidateQueries({ queryKey: routinesQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: ['agents'] })
      toast.success(enabled ? `“${job.name}” is on` : `“${job.name}” is off`)
    },
    onError: (err) => toast.error(err.message),
  })
  const enabled = toggle.isPending ? Boolean(toggle.variables) : job.enabled
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <TriggerIcon trigger={job.trigger} />
      <Link
        to="/routines/$routineId"
        params={{ routineId: job.id }}
        className="flex min-w-0 flex-1 flex-col hover:underline"
      >
        <span className="truncate font-medium text-foreground">{describeTrigger(job.trigger)}</span>
        <span className="truncate text-xs text-muted-foreground">{job.name}</span>
      </Link>
      <Switch
        aria-label={`Run ${job.name}`}
        checked={enabled}
        disabled={!canEdit || toggle.isPending}
        onCheckedChange={(on) => toggle.mutate(on)}
      />
    </li>
  )
}

/** Which agent a job belongs to: customer follow-ups are the sales agent's. */
const ownerOf = (r: RoutineItem) => (r.followUp ? 'sales' : r.agentKey)
const isEvent = (r: RoutineItem) => Boolean(r.followUp) || r.trigger.type === 'event'

/** What the agent does when something happens in the shop: a new order, low stock, a customer going quiet. */
function Events({ agent }: { agent: AgentSummary }) {
  const navigate = useNavigate()
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
  const [examples, setExamples] = useState(false)
  const events = (routines ?? []).filter((r) => isEvent(r) && ownerOf(r) === agent.id)
  // Ready-made events install for the built-in agents; agents the owner made start from a blank one.
  const hasExamples = agent.id === 'sales' || agent.id === 'assistant'
  return (
    <div className="flex flex-col gap-3">
      <Group
        title="When something happens"
        action={
          canEdit && (
            <Button size="sm" variant="outline" className="h-7" asChild>
              <Link to="/agents/$agentId/events/new" params={{ agentId: agent.id }}>
                <Plus data-icon="inline-start" />
                Add event
              </Link>
            </Button>
          )
        }
      >
        {isPending && (
          <li className="p-3">
            <Skeleton className="h-10" />
          </li>
        )}
        {!isPending && events.length === 0 && (
          <li className="px-4 py-6 text-center text-muted-foreground">
            {agent.kind === 'customer'
              ? 'Nothing yet. Add one to follow up with customers, like chasing unpaid orders.'
              : 'Nothing yet. Add one to react to a new order, low stock or a cancelled order.'}
          </li>
        )}
        {events.map((job) => (
          <JobRow key={job.id} job={job} canEdit={canEdit} />
        ))}
      </Group>
      {hasExamples && canEdit && (
        <button
          type="button"
          onClick={() => setExamples((v) => !v)}
          className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Examples
          <ChevronDown className={cn('size-3.5 transition-transform', examples && 'rotate-180')} />
        </button>
      )}
      {examples && (
        <TemplateGallery
          mode="event"
          agent={agent.id}
          onCustomize={(t) =>
            void navigate({
              to: '/agents/$agentId/events/new',
              params: { agentId: agent.id },
              search: { template: t.key },
            })
          }
          onOpenAdded={(key) => {
            const added = routines?.find((r) => r.templateKey === key)
            if (added) void navigate({ to: '/routines/$routineId', params: { routineId: added.id } })
          }}
        />
      )}
    </div>
  )
}

/** Its routines: what it does at set times. */
function TimedJobs({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
  const jobs = (routines ?? []).filter((r) => !isEvent(r) && r.agentKey === agent.id)
  return (
    <Group
      title="At set times"
      action={
        canEdit && (
          <Button size="sm" variant="outline" className="h-7" asChild>
            <Link to="/routines/new" search={{ agent: agent.id }}>
              <Plus data-icon="inline-start" />
              New routine
            </Link>
          </Button>
        )
      }
    >
      {isPending && (
        <li className="p-3">
          <Skeleton className="h-10" />
        </li>
      )}
      {!isPending && jobs.length === 0 && (
        <li className="px-4 py-6 text-center text-muted-foreground">
          No jobs yet. Add one for a morning check or a weekly report.
        </li>
      )}
      {jobs.map((job) => (
        <JobRow key={job.id} job={job} canEdit={canEdit} />
      ))}
    </Group>
  )
}
