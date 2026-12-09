import type { AgentId, AgentSummary } from '@harbor/shared'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { MoreHorizontal, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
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
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { VersionHistory } from '@/features/changes/history'
import { BarChart, type BarRow, Legend, type Series } from '@/features/reports/charts'
import { useAbility } from '@/hooks/use-ability'
import { agentActivityQuery, agentsQuery, aiSettingsQuery, deleteAgent, pauseAgent, playbooksQuery } from '@/lib/api'
import { IdentityEditor } from './settings'

/** The name and job of an agent the owner made, edited where they're shown. */
export function Identity({ agent }: { agent: AgentSummary }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Change name"
          className="group -mx-1.5 flex flex-col gap-0.5 rounded-lg px-1.5 py-1 text-start hover:bg-accent"
        >
          <h1 className="flex items-center gap-1.5 text-[17px] font-semibold tracking-[-0.01em] text-foreground">
            {agent.name}
            <Pencil className="size-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
          </h1>
          <p className="text-pretty text-muted-foreground">{agent.job || 'Say what it does'}</p>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 text-[13px]">
        {open && <IdentityEditor agent={agent} close={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  )
}

/** ⋯ on an agent the owner made: remove it (its jobs go back to the operations agent). */
export function AgentMenu({ id, name }: { id: AgentId; name: string }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const remove = useMutation({
    mutationFn: () => deleteAgent(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: playbooksQuery.queryKey })
      toast.success(`${name} removed`)
      void navigate({ to: '/agents' })
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="size-7" aria-label="More">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onClick={() => setAsking(true)}>
            <Trash2 />
            Remove agent
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its routines move to the operations agent. Its skills stay in the library.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Its Activity panel: what waits for you, the last two weeks in numbers, then what it did. */
export function Overview({ id }: { id: AgentId }) {
  const { data: agents } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === id)
  return (
    <div className="flex flex-col gap-5">
      {agent && agent.needs.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl bg-primary/6 px-4 py-3">
          <span className="text-[11px] font-semibold tracking-wide text-primary uppercase">Needs you</span>
          {agent.needs.map((n) => (
            <a key={n.label} href={n.link} className="font-medium text-foreground hover:text-primary">
              {n.label} →
            </a>
          ))}
        </div>
      )}
      {agent && <TwoWeeks agent={agent} />}
      <Activity id={id} />
    </div>
  )
}

/** The last 14 days as stacked bars, with the week's numbers in one line above. */
function TwoWeeks({ agent }: { agent: AgentSummary }) {
  const series: Series[] =
    agent.kind === 'customer'
      ? [
          { key: 'replied', label: 'Replies', className: 'bg-primary' },
          { key: 'handed', label: 'Handed to you', className: 'bg-muted-foreground/45' },
        ]
      : [
          { key: 'done', label: 'Jobs done', className: 'bg-primary' },
          { key: 'chats', label: 'Chats', className: 'bg-primary/40' },
          { key: 'failed', label: 'Jobs failed', className: 'bg-destructive' },
        ]
  const rows: BarRow[] = agent.days.map((d) => {
    const date = new Date(`${d.date}T00:00:00`)
    return {
      key: d.date,
      label: format(date, 'd MMM'),
      title: format(date, 'EEE d MMM'),
      values: d.values,
    }
  })
  return (
    <section className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold text-foreground">Last 14 days</h3>
        <p className="text-xs text-muted-foreground tabular-nums">
          This week: {agent.stats.map((s) => `${s.value} ${s.label.toLowerCase()}`).join(' · ')}
        </p>
      </div>
      <BarChart label={`${agent.name}, last 14 days`} rows={rows} series={series} empty="Nothing in the last 14 days" />
      <Legend series={series} />
    </section>
  )
}

/** What the agent did lately, newest first. */
function Activity({ id }: { id: AgentId }) {
  const { data, isPending, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery(agentActivityQuery(id))
  const items = data?.pages.flatMap((p) => p.items)
  if (isPending || !items) return <Skeleton className="h-60 rounded-xl" />
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-foreground">Recent</h3>
        {id === 'sales' && (
          <Link to="/ai-day" className="text-xs font-medium text-primary hover:underline">
            Open AI’s day →
          </Link>
        )}
      </div>
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
          {id === 'assistant' ? 'You haven’t asked it anything yet.' : 'Nothing yet.'}
        </p>
      ) : (
        <ol className="flex flex-col overflow-hidden rounded-xl border">
          {items.map((it) => {
            const when = (
              <time
                dateTime={it.at}
                title={new Date(it.at).toLocaleString()}
                className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums"
              >
                {formatDistanceToNowStrict(new Date(it.at), { addSuffix: true })}
              </time>
            )
            const body = <span className="line-clamp-2 min-w-0 flex-1 text-foreground">{it.text}</span>
            return (
              <li key={it.id} className="border-b last:border-b-0">
                {it.link ? (
                  <a href={it.link} className="flex items-start gap-3 px-4 py-2.5 hover:bg-accent/60">
                    {when}
                    {body}
                  </a>
                ) : (
                  <div className="flex items-start gap-3 px-4 py-2.5">
                    {when}
                    {body}
                  </div>
                )}
              </li>
            )
          })}
          {hasNextPage && (
            <li>
              <button
                type="button"
                disabled={isFetchingNextPage}
                onClick={() => void fetchNextPage()}
                className="w-full px-4 py-2.5 text-start text-xs font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              >
                {isFetchingNextPage ? 'Loading…' : 'Show more'}
              </button>
            </li>
          )}
        </ol>
      )}
    </section>
  )
}

export function PauseButton({ paused }: { paused: boolean }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const toggle = useMutation({
    mutationFn: (next: boolean) => pauseAgent('sales', next),
    onSuccess: (_, next) => {
      void queryClient.invalidateQueries({ queryKey: agentsQuery.queryKey })
      void queryClient.invalidateQueries({ queryKey: aiSettingsQuery.queryKey })
      toast.success(next ? 'Paused' : 'Resumed')
    },
    onError: (err) => toast.error(err.message),
  })
  return (
    <>
      <Button
        size="sm"
        variant={paused ? 'default' : 'ghost'}
        className="h-6 gap-1 px-1.5 text-xs [&_svg]:size-3"
        disabled={toggle.isPending}
        onClick={() => (paused ? toggle.mutate(false) : setAsking(true))}
      >
        {paused ? <Play data-icon="inline-start" /> : <Pause data-icon="inline-start" />}
        {paused ? 'Resume' : 'Pause'}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pause the shop assistant?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops replying on every channel; new messages wait for your team. Resume any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it on</AlertDialogCancel>
            <AlertDialogAction onClick={() => toggle.mutate(true)}>Pause</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

/** Earlier versions of the agent's instructions (and for Sales, of the shop's AI settings its personality lives in). */
export function InstructionsHistory({ id }: { id: AgentId }) {
  const canEdit = useAbility().can('update', 'Workspace')
  if (!canEdit) return null
  const wrap = (title: string) => (list: ReactNode) => (
    <section className="flex max-w-3xl flex-col gap-3">
      <h3 className="font-semibold text-foreground">{title}</h3>
      {list}
    </section>
  )
  return (
    <>
      <VersionHistory
        kind="agent"
        itemId={id}
        canEdit
        refresh={[agentsQuery.queryKey]}
        wrap={wrap(id === 'sales' ? 'Instructions history' : 'History')}
      />
      {id === 'sales' && (
        <VersionHistory
          kind="ai_settings"
          itemId="shop"
          canEdit
          refresh={[aiSettingsQuery.queryKey]}
          wrap={wrap('Personality and rules history')}
        />
      )}
    </>
  )
}
