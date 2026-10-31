import { type AgentSummary, describeTrigger, type RoutineItem } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Lock, MessageSquareText, Plus, Send } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { channelMeta } from '@/features/inbox/channel'
import { TriggerIcon } from '@/features/routines/trigger-icon'
import { AiModeSwitch } from '@/features/settings/channels'
import { useAbility } from '@/hooks/use-ability'
import { inboxesQuery, routinesQuery, updateRoutine } from '@/lib/api'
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

/** What wakes an agent: customer messages for the sales agent; asking it, and its Autopilot jobs, for the others. */
export function WakesOn({ agent }: { agent: AgentSummary }) {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {agent.kind === 'customer' ? <CustomerMessages /> : <TeamTriggers agent={agent} />}
    </div>
  )
}

function CustomerMessages() {
  const { data: inboxes, isPending } = useQuery(inboxesQuery)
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
            end={<AiModeSwitch inbox={inbox} />}
          />
        )
      })}
    </Group>
  )
}

function TeamTriggers({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: routines, isPending } = useQuery(routinesQuery)
  // Customer follow-ups aren't AI jobs of an agent; they're run by the sales side.
  const jobs = (routines ?? []).filter((r) => r.agentKey === agent.id && !r.followUp)
  return (
    <>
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
      <Group
        title="Jobs"
        action={
          canEdit && (
            <Button size="sm" variant="outline" className="h-7" asChild>
              <Link to="/autopilot/new" search={{ agent: agent.id }}>
                <Plus data-icon="inline-start" />
                New Autopilot job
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
            No jobs yet. Add one to have it work on a schedule or when something happens.
          </li>
        )}
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} canEdit={canEdit} />
        ))}
      </Group>
    </>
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
        to="/autopilot/$routineId"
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
