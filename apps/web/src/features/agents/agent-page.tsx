import { type AgentId, type AgentSummary, formatUsd, isBuiltInAgent, type Playbook } from '@omni/shared'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { format, formatDistanceToNowStrict } from 'date-fns'
import { MessageSquareText, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2, Users } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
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
import { openAssistant } from '@/features/assistant/open'
import { VersionHistory } from '@/features/changes/history'
import { BarChart, type BarRow, Legend, type Series } from '@/features/reports/charts'
import { SettingsAiPermissions } from '@/features/settings/ai-permissions'
import { AttachDialog, PlaybookDialog, SettingsPlaybooks } from '@/features/settings/playbooks'
import { useAbility } from '@/hooks/use-ability'
import {
  agentActivityQuery,
  agentsQuery,
  aiSettingsQuery,
  deleteAgent,
  learningsQuery,
  pauseAgent,
  playbooksQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Status } from '.'
import { Personality } from './ai-profile'
import { CustomerAgentScreen } from './customer-agent-page'
import { AgentMemory } from './memory'
import { AGENT_META, type AgentTab } from './meta'
import { Playground } from './playground'
import { Practice } from './practice'
import { SalesMemory } from './sales-memory'
import {
  AgentInstructions,
  BuiltInInstructions,
  GoLiveButton,
  IdentityEditor,
  LimitValue,
  ModelValue,
  NeverRules,
} from './settings'
import { Testers } from './testers'
import { CustomerTools, SalesTools, TeamTools } from './tools'
import { BuiltIn, WakesOn } from './wakes-on'

const route = getRouteApi('/_authenticated/agents/$agentId')

/**
 * One agent, Multica-style: who it is and what it works with on the left; what it did and what shapes it on the
 * right. The sales agent has the most to shape; the operations agent shows its work and skills.
 */
export function AgentPage() {
  const { agentId } = route.useParams()
  const id = agentId as AgentId
  const { data: agents } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === id)
  const name = agent?.name ?? (isBuiltInAgent(id) ? AGENT_META[id].name : '')
  // A customer agent the owner made fits on one screen, with a test chat beside it.
  if (agent?.kind === 'customer' && !agent.builtIn)
    return (
      <CustomerAgentScreen
        agent={agent}
        identity={<Identity agent={agent} />}
        menu={<AgentMenu id={id} name={agent.name} />}
      />
    )
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader title={name} back={{ to: '/agents', label: 'Agents' }} />
      <div className="flex flex-col gap-4 px-4 pt-4 pb-12 md:px-6">
        <div className="flex flex-wrap items-start gap-5">
          <SidePanel id={id} />
          <AgentTabs id={id} />
        </div>
      </div>
    </div>
  )
}

/** Who the agent is, how it's doing, and what it works with. */
function SidePanel({ id }: { id: AgentId }) {
  const meta = isBuiltInAgent(id) ? AGENT_META[id] : undefined
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: agents } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === id)
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const skills = playbooks.filter((p) => p.agents.includes(id))
  const others = playbooks.filter((p) => !p.agents.includes(id))
  const [editing, setEditing] = useState<Playbook | 'new' | null>(null)
  const [attaching, setAttaching] = useState(false)
  const [trying, setTrying] = useState(false)
  const [practising, setPractising] = useState(false)
  // Its own cap when the owner set one, else the shop's.
  const cap = agent?.monthlyLimitUsd ?? agent?.shopLimitUsd ?? null
  const share = agent && cap ? Math.min(100, (agent.costUsd / cap) * 100) : null
  const name = agent?.name ?? meta?.name ?? ''
  const custom = agent ? !agent.builtIn : !isBuiltInAgent(id)

  return (
    <aside className="flex flex-[1_1_260px] flex-col gap-4 rounded-xl border p-4 md:max-w-[300px]">
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <AgentAvatar
            agentKey={id}
            className="size-10 rounded-[10px]"
            working={Boolean(agent?.working && !agent.paused)}
          />
          {custom && canEdit && agent && <AgentMenu id={id} name={agent.name} />}
        </div>
        {custom && canEdit && agent ? (
          <Identity agent={agent} />
        ) : (
          <>
            <h1 className="flex items-center gap-2 text-[17px] font-semibold tracking-[-0.01em] text-foreground">
              {name}
              <BuiltIn />
            </h1>
            <p className="text-pretty text-muted-foreground">{agent?.job ?? meta?.job}</p>
          </>
        )}
        {agent && (
          <div className="flex items-center gap-2">
            <Status on={agent.on} paused={agent.paused} working={agent.working} draft={agent.status === 'draft'} />
            {id === 'sales' && canEdit && <PauseButton paused={agent.paused} />}
            {agent.kind === 'customer' && custom && canEdit && <GoLiveButton agent={agent} />}
          </div>
        )}
      </div>

      <dl className="grid grid-cols-[76px_1fr] gap-x-3 gap-y-2 border-t pt-4">
        <dt className="text-muted-foreground">Model</dt>
        <dd className="min-w-0">{agent ? <ModelValue agent={agent} field="model" /> : '…'}</dd>
        {agent?.kind === 'owner' && (
          <>
            <dt className="text-muted-foreground">Job model</dt>
            <dd className="min-w-0">
              <ModelValue agent={agent} field="cheapModel" />
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Cost</dt>
        <dd className="flex flex-col gap-1.5 text-foreground tabular-nums">
          {agent ? `${formatUsd(agent.costUsd)} this month` : '…'}
          {share !== null && cap && (
            <>
              <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, share)}%` }} />
              </span>
              <span className="text-xs text-muted-foreground">
                of {agent?.monthlyLimitUsd ? 'its' : 'the shop’s'} {formatUsd(cap)} limit
              </span>
            </>
          )}
        </dd>
        <dt className="text-muted-foreground">Limit</dt>
        <dd className="min-w-0">{agent ? <LimitValue agent={agent} /> : '…'}</dd>
      </dl>

      {agent?.kind === 'customer' && custom && agent.status === 'draft' && <Testers agent={agent} canEdit={canEdit} />}

      <section className="flex flex-col gap-2 border-t pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            Skills {skills.length}
          </h3>
          {canEdit && (
            <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => setAttaching(true)}>
              <Plus data-icon="inline-start" />
              Attach
            </Button>
          )}
        </div>
        {skills.length ? (
          <div className="flex flex-wrap gap-1.5">
            {skills.slice(0, 6).map((p) => (
              <Link
                key={p.id}
                to="/agents"
                search={{ tab: 'skills' }}
                title="Open in the skills library"
                className={cn(
                  'max-w-full truncate rounded-md bg-muted px-2 py-0.5 text-xs text-foreground hover:bg-accent',
                  !p.enabled && 'text-muted-foreground line-through',
                )}
              >
                {p.name}
              </Link>
            ))}
            {skills.length > 6 && (
              <Link
                to="/agents/$agentId"
                params={{ agentId: id }}
                search={{ tab: 'skills' }}
                className="rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
              >
                +{skills.length - 6} more
              </Link>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">None yet.</p>
        )}
      </section>

      {agent?.kind === 'customer' && custom && canEdit && (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button variant="outline" size="sm" onClick={() => setTrying(true)}>
            <MessageSquareText data-icon="inline-start" />
            Try it
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link to="/agents/$agentId/build" params={{ agentId: id }}>
              Change it by chatting
            </Link>
          </Button>
        </div>
      )}
      {id === 'sales' && canEdit && (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button variant="outline" size="sm" onClick={() => setTrying(true)}>
            <MessageSquareText data-icon="inline-start" />
            Try it
          </Button>
          <Button variant="outline" size="sm" onClick={() => setPractising(true)}>
            <Users data-icon="inline-start" />
            Practice chats
          </Button>
        </div>
      )}
      {agent?.kind === 'owner' && (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button variant="outline" size="sm" onClick={() => openAssistant('', id)}>
            <MessageSquareText data-icon="inline-start" />
            Chat
          </Button>
          {canEdit && (
            <Button variant="outline" size="sm" asChild>
              <Link to="/routines/new" search={{ agent: id }}>
                <Plus data-icon="inline-start" />
                New job
              </Link>
            </Button>
          )}
        </div>
      )}
      {id === 'assistant' && (
        <p className="border-t pt-4 text-xs text-muted-foreground">
          Open it from the sparkle button or on{' '}
          <Link to="/settings/telegram" className="font-medium text-primary hover:underline">
            Telegram
          </Link>
          . It runs your{' '}
          <Link to="/routines" className="font-medium text-primary hover:underline">
            routines
          </Link>
          .
        </p>
      )}

      {id === 'sales' && canEdit && <Playground open={trying} onOpenChange={setTrying} />}
      {agent?.kind === 'customer' && custom && canEdit && (
        <Playground open={trying} onOpenChange={setTrying} agentKey={id} name={agent.name} />
      )}
      {id === 'sales' && canEdit && <Practice open={practising} onOpenChange={setPractising} />}
      <PlaybookDialog value={editing} agent={id} onClose={() => setEditing(null)} />
      <AttachDialog
        open={attaching}
        onOpenChange={setAttaching}
        agent={id}
        skills={others}
        onNew={() => {
          setAttaching(false)
          setEditing('new')
        }}
      />
    </aside>
  )
}

/** The name and job of an agent the owner made, edited where they're shown. */
function Identity({ agent }: { agent: AgentSummary }) {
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
function AgentMenu({ id, name }: { id: AgentId; name: string }) {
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

const _plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

function AgentTabs({ id }: { id: AgentId }) {
  const { tab = 'activity' } = route.useSearch()
  const { data: pending = [] } = useQuery({ ...learningsQuery('proposed'), enabled: id === 'sales' })
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const skills = playbooks.filter((p) => p.agents.includes(id)).length
  const { data: agents } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === id)
  // A customer agent the owner made shares the sales agent's triggers and memory; its tools are groups it's given.
  const own = agent?.kind === 'customer' && !agent.builtIn
  const tabs: { id: AgentTab; label: string; count?: number; highlight?: boolean }[] = [
    { id: 'activity', label: 'Activity' },
    { id: 'instructions', label: 'Instructions' },
    { id: 'skills', label: 'Skills', count: skills },
    ...(own
      ? [{ id: 'limits' as const, label: 'Tools' }]
      : [
          { id: 'wakes' as const, label: 'Triggers' },
          { id: 'limits' as const, label: 'Tools' },
          { id: 'memory' as const, label: 'Memory', count: pending.length, highlight: true },
        ]),
  ]
  const current = tabs.some((t) => t.id === tab) ? tab : 'activity'
  return (
    <section className="min-w-0 flex-[999_1_560px] overflow-hidden rounded-xl border">
      <nav aria-label={agent?.name ?? 'Agent'} className="flex gap-5 overflow-x-auto border-b bg-sidebar px-4">
        {tabs.map((t) => (
          <Link
            key={t.id}
            to="/agents/$agentId"
            params={{ agentId: id }}
            search={t.id === 'activity' ? {} : { tab: t.id }}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
              current === t.id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {!!t.count && (
              <span
                className={cn(
                  'rounded-full px-1.5 text-[11px] tabular-nums',
                  t.highlight ? 'bg-ai-soft text-ai' : 'bg-muted text-muted-foreground',
                )}
              >
                {t.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div className="p-4 md:p-5">
        {current === 'activity' && <Overview id={id} />}
        {current === 'instructions' && agent && (
          <div className="flex flex-col gap-8">
            {id === 'sales' ? (
              <Personality />
            ) : (
              <AgentInstructions key={[...agent.steps, ...agent.handOver, agent.topics].join('\n')} agent={agent} />
            )}
            {agent.kind === 'customer' && !agent.builtIn && (
              <NeverRules key={agent.neverRules.join('|')} agent={agent} />
            )}
            <BuiltInInstructions agent={agent} />
            <InstructionsHistory id={id} />
          </div>
        )}
        {current === 'skills' && <SettingsPlaybooks agent={id} />}
        {current === 'memory' && (id === 'sales' ? <SalesMemory /> : agent && <AgentMemory agent={agent} />)}
        {current === 'wakes' && agent && <WakesOn agent={agent} />}
        {current === 'limits' &&
          (id === 'sales' ? (
            <div className="flex flex-col gap-8">
              <div className="max-w-3xl">
                <SalesTools />
              </div>
              <SettingsAiPermissions />
            </div>
          ) : agent?.kind === 'customer' ? (
            <CustomerTools agent={agent} />
          ) : (
            agent && <TeamTools agent={agent} />
          ))}
      </div>
    </section>
  )
}

/** The activity tab: what waits for you, the week in numbers, then what it did. */
function Overview({ id }: { id: AgentId }) {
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

/** What the agent did lately, newest first. */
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

function PauseButton({ paused }: { paused: boolean }) {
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
            <AlertDialogTitle>Pause the sales agent?</AlertDialogTitle>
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
function InstructionsHistory({ id }: { id: AgentId }) {
  const canEdit = useAbility().can('update', 'Workspace')
  if (!canEdit) return null
  const wrap = (title: string) => (list: React.ReactNode) => (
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
