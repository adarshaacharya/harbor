import { type AgentId, type AgentSummary, formatUsd, isBuiltInAgent, type Playbook } from '@omni/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { ArrowLeft, MessageSquareText, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2, Users } from 'lucide-react'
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
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { openAssistant } from '@/features/assistant/open'
import { SettingsAiPermissions } from '@/features/settings/ai-permissions'
import { AttachDialog, PlaybookDialog, SettingsPlaybooks } from '@/features/settings/playbooks'
import { SuggestionsTab } from '@/features/train'
import { Personality } from '@/features/train/ai-profile'
import { Playground } from '@/features/train/playground'
import { Practice } from '@/features/train/practice'
import { useAbility } from '@/hooks/use-ability'
import {
  agentActivityQuery,
  agentsQuery,
  aiSettingsQuery,
  aiToolsQuery,
  catalogSourceQuery,
  connectorsQuery,
  deleteAgent,
  knowledgeQuery,
  learningsQuery,
  pauseAgent,
  playbooksQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Status } from '.'
import { AGENT_META, type AgentTab, initialOf } from './meta'
import { AgentInstructions, IdentityEditor, LimitValue, ModelValue } from './settings'

const route = getRouteApi('/_authenticated/agents/$agentId')

/**
 * One agent, Multica-style: who it is and what it works with on the left; what it did and what shapes it on the
 * right. The sales agent has the most to shape; the shop assistant shows its work and skills.
 */
export function AgentPage() {
  const { agentId } = route.useParams()
  const id = agentId as AgentId
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <div className="flex flex-col gap-4 px-4 pt-4 pb-12 md:px-6">
        <Link
          to="/agents"
          className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Agents
        </Link>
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
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const { data: catalog } = useQuery(catalogSourceQuery)
  const { data: apis = [] } = useQuery({ ...aiToolsQuery, enabled: id === 'sales' })
  const { data: connectors = [] } = useQuery({ ...connectorsQuery, enabled: id !== 'sales' })
  const skills = playbooks.filter((p) => p.agents.includes(id))
  const others = playbooks.filter((p) => !p.agents.includes(id))
  const [editing, setEditing] = useState<Playbook | 'new' | null>(null)
  const [attaching, setAttaching] = useState(false)
  const [trying, setTrying] = useState(false)
  const [practising, setPractising] = useState(false)
  const store =
    catalog?.source?.kind === 'woocommerce'
      ? 'WooCommerce'
      : catalog?.source?.kind === 'shopify'
        ? 'Shopify'
        : catalog?.source
          ? 'Google Sheet'
          : null
  const uses = [
    'Products',
    store,
    knowledge.length ? `Knowledge (${knowledge.length})` : null,
    id === 'sales' && apis.length ? plural(apis.length, 'own API') : null,
    id !== 'sales' && connectors.length ? plural(connectors.length, 'connector') : null,
  ].filter(Boolean)
  // Its own cap when the owner set one, else the shop's.
  const cap = agent?.monthlyLimitUsd ?? agent?.shopLimitUsd ?? null
  const share = agent && cap ? Math.min(100, (agent.costUsd / cap) * 100) : null
  const name = agent?.name ?? meta?.name ?? ''
  const custom = !isBuiltInAgent(id)

  return (
    <aside className="flex flex-[1_1_260px] flex-col gap-4 rounded-xl border p-4 md:max-w-[300px]">
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <span
            className={cn(
              'flex size-10 items-center justify-center rounded-xl text-base font-semibold',
              id === 'sales' ? 'bg-primary/10 text-primary' : 'bg-muted text-foreground',
            )}
          >
            {initialOf(name)}
          </span>
          {custom && canEdit && agent && <AgentMenu id={id} name={agent.name} />}
        </div>
        {custom && canEdit && agent ? (
          <Identity agent={agent} />
        ) : (
          <>
            <h1 className="text-[17px] font-semibold tracking-[-0.01em] text-foreground">{name}</h1>
            <p className="text-pretty text-muted-foreground">{agent?.job ?? meta?.job}</p>
          </>
        )}
        {agent && (
          <div className="flex items-center gap-2">
            <Status on={agent.on} paused={agent.paused} />
            {id === 'sales' && canEdit && <PauseButton paused={agent.paused} />}
          </div>
        )}
      </div>

      <dl className="grid grid-cols-[76px_1fr] gap-x-3 gap-y-2 border-t pt-4">
        <dt className="text-muted-foreground">Works on</dt>
        <dd className="min-w-0 break-words text-foreground">{agent?.where ?? '…'}</dd>
        <dt className="text-muted-foreground">Model</dt>
        <dd className="min-w-0">{agent ? <ModelValue agent={agent} field="model" /> : '…'}</dd>
        {agent?.kind === 'owner' && (
          <>
            <dt className="text-muted-foreground">Jobs on</dt>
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
            {skills.slice(0, 8).map((p) => (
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
            {skills.length > 8 && (
              <Link
                to="/agents/$agentId"
                params={{ agentId: id }}
                search={{ tab: 'skills' }}
                className="rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
              >
                +{skills.length - 8} more
              </Link>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">None yet.</p>
        )}
      </section>

      <section className="flex flex-col gap-1.5 border-t pt-4">
        <h3 className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Uses</h3>
        <p className="text-foreground">{uses.join(' · ')}</p>
      </section>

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
              <Link to="/autopilot/new" search={{ agent: id }}>
                <Plus data-icon="inline-start" />
                Give it a job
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
          <Link to="/autopilot" className="font-medium text-primary hover:underline">
            Autopilot
          </Link>{' '}
          jobs.
        </p>
      )}

      {id === 'sales' && canEdit && <Playground open={trying} onOpenChange={setTrying} />}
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

/** ⋯ on an agent the owner made: remove it (its jobs go back to the shop assistant). */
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
              Its Autopilot jobs move to the shop assistant. Its skills stay in the library.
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

/** What the shop assistant can use. Per-agent tool choices come later; for now they're set per connector. */
function AssistantTools() {
  return (
    <section className="flex max-w-3xl flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-semibold text-foreground">What it can use</h3>
        <p className="text-muted-foreground">Changes to stock, prices, orders and messages always ask you first.</p>
      </div>
      <ul className="flex flex-col divide-y rounded-xl border">
        {TOOLS.map((t) => (
          <li key={t.name} className="flex items-center gap-3 px-4 py-3">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium text-foreground">{t.name}</span>
              <span className="text-xs text-muted-foreground">{t.what}</span>
            </span>
            {t.link && (
              <Link to={t.link} className="text-xs font-medium text-primary hover:underline">
                Set up →
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

const TOOLS: { name: string; what: string; link?: '/settings/connectors' | '/settings/ai-tools' }[] = [
  { name: 'Shop data', what: 'Chats, orders, customers, products and reports.' },
  { name: 'Files', what: 'Reads what you send it; makes charts, Excel and PDF.' },
  { name: 'Connectors', what: 'Outside services you connected.', link: '/settings/connectors' },
  { name: 'Your own APIs', what: 'Tools you added for your systems.', link: '/settings/ai-tools' },
]

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

function AgentTabs({ id }: { id: AgentId }) {
  const { tab = 'activity' } = route.useSearch()
  const { data: pending = [] } = useQuery({ ...learningsQuery('proposed'), enabled: id === 'sales' })
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const skills = playbooks.filter((p) => p.agents.includes(id)).length
  const { data: agents } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === id)
  // The same tabs for every agent.
  const tabs: { id: AgentTab; label: string; count?: number; highlight?: boolean }[] = [
    { id: 'activity', label: 'Activity' },
    { id: 'instructions', label: 'Instructions' },
    { id: 'skills', label: 'Skills', count: skills },
    { id: 'learned', label: 'Learned', count: pending.length, highlight: true },
    { id: 'limits', label: 'Tools & limits' },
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
        {current === 'instructions' &&
          (id === 'sales' ? (
            <Personality />
          ) : agent ? (
            <AgentInstructions key={agent.instructions} agent={agent} />
          ) : null)}
        {current === 'skills' && <SettingsPlaybooks agent={id} />}
        {current === 'learned' &&
          (id === 'sales' ? (
            <SuggestionsTab />
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
              Nothing yet. What it learns from your corrections shows here.
            </p>
          ))}
        {current === 'limits' && (id === 'sales' ? <SettingsAiPermissions /> : <AssistantTools />)}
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
      {agent && (
        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Last 7 days</span>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {agent.stats.map((s) => (
              <div key={s.label} className="flex flex-col gap-0.5 rounded-xl border px-3.5 py-2.5">
                <dt className="text-xs text-muted-foreground">{s.label}</dt>
                <dd className="text-lg font-semibold text-foreground tabular-nums">{s.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <Activity id={id} />
    </div>
  )
}

/** What the agent did lately, newest first. */
function Activity({ id }: { id: AgentId }) {
  const { data: items, isPending } = useQuery(agentActivityQuery(id))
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
        variant={paused ? 'default' : 'outline'}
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
