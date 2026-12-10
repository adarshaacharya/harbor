import { type AgentSummary, formatUsd } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { BookOpen, Bot, ChevronDown, ClipboardList, FileUp, PenLine, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { AddKnowledgeDialog } from '@/features/settings/knowledge'
import { PlaybookDialog, SettingsPlaybooks } from '@/features/settings/playbooks'
import { SkillFileDialog, useSkillFile } from '@/features/settings/playbooks/skill-file'
import { useAbility } from '@/hooks/use-ability'
import {
  abilitiesQuery,
  agentsOverviewQuery,
  agentsQuery,
  artifactsQuery,
  knowledgeQuery,
  playbooksQuery,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Prebuilt } from './abilities'
import { AgentFileDialog, useAgentFile } from './agent-file'
import { ArtifactsTab, NewArtifactDialog } from './artifacts/tab'
import { KnowledgeTab } from './knows'
import type { AgentsPageTab, NewThing } from './meta'
import { NewAgentDialog } from './new-agent'
import { SuggestSetupButton } from './setup'
import { BuiltIn } from './wakes-on'

/** The page's tabs. Agents, Skills and Artifacts each have the shop's own and prebuilt ones to add. */
const TABS: { id: AgentsPageTab; label: string; library?: { yours: string; name: string } }[] = [
  { id: 'agents', label: 'Agents', library: { yours: 'Your agents', name: 'Prebuilt' } },
  { id: 'skills', label: 'Skills', library: { yours: 'Your skills', name: 'Prebuilt' } },
  { id: 'knowledge', label: 'Knowledge' },
  { id: 'artifacts', label: 'Artifacts', library: { yours: 'Your artifacts', name: 'Prebuilt' } },
]

/**
 * The AI that works in the shop, in four tabs with one idea each: the agents, the skills they share and the
 * artifacts made from skills (each as cards, like folders: the shop's own, and prebuilt ones to add), and
 * what they know. New things are made from one New menu in the header, never from buttons repeated in a tab.
 */
export function AgentsPage() {
  const { tab = 'agents', view, skill, new: making } = getRouteApi('/_authenticated/agents/').useSearch()
  const navigate = useNavigate()
  const { data: agents = [] } = useQuery(agentsQuery)
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const { data: abilities = [] } = useQuery(abilitiesQuery)
  const { data: forms } = useQuery(artifactsQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  const agentFile = useAgentFile()
  const skillFile = useSkillFile()
  // Each New dialog is in the address, so /agents/new and links can open one.
  const setMaking = (thing: NewThing | undefined) =>
    void navigate({ to: '/agents', search: (s) => ({ ...s, new: thing }), replace: !thing })
  const dialog = (thing: NewThing) => ({
    open: making === thing,
    onOpenChange: (open: boolean) => setMaking(open ? thing : undefined),
  })
  const counts: Record<AgentsPageTab, { yours: number; library: number }> = {
    agents: { yours: agents.length, library: abilities.filter((a) => a.kind === 'agent' && !a.ref).length },
    skills: { yours: playbooks.length, library: abilities.filter((a) => a.kind === 'skill' && !a.ref).length },
    knowledge: { yours: knowledge.length, library: 0 },
    artifacts: { yours: forms?.artifacts.length ?? 0, library: forms?.templates.length ?? 0 },
  }
  const current = TABS.find((t) => t.id === tab)
  const browsing = view === 'browse' && !!current?.library
  const body = 'flex flex-col gap-7 px-4 pt-4 pb-12 md:px-6'
  const skills = (
    <div className={body}>{browsing ? <Prebuilt kind="skill" /> : <SettingsPlaybooks openSkill={skill} />}</div>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Agents"
        description="The AI that works in your shop: its skills, what it knows, and artifacts (forms customers tap through in a chat)."
        actions={
          canEdit && (
            <>
              <SuggestSetupButton />
              <NewMenu onPick={setMaking} />
            </>
          )
        }
      />
      <nav aria-label="Agents" className="flex shrink-0 gap-5 border-b px-4 md:px-6">
        {TABS.map((t) => (
          <Link
            key={t.id}
            to="/agents"
            search={t.id === 'agents' ? {} : { tab: t.id }}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
              tab === t.id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {!!counts[t.id].yours && (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">{counts[t.id].yours}</span>
            )}
          </Link>
        ))}
      </nav>
      {tab === 'agents' && !browsing && <Overview agents={agents} />}
      {current?.library && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 md:px-6">
          <Views tab={current.id} names={current.library} browsing={browsing} counts={counts[current.id]} />
        </div>
      )}
      {/* An agent file dropped on the cards is added too. */}
      {tab === 'agents' &&
        (browsing ? (
          <div className={body}>
            <Prebuilt kind="agent" />
          </div>
        ) : canEdit ? (
          agentFile.drop(<AgentCards />, () => setMaking('agent-file'))
        ) : (
          <AgentCards />
        ))}
      {/* A skill file dropped on the skills is checked in its dialog too. */}
      {tab === 'skills' && (canEdit ? skillFile.drop(skills, () => setMaking('skill-file')) : skills)}
      {canEdit && (
        <>
          <NewAgentDialog {...dialog('agent')} />
          <PlaybookDialog value={making === 'skill' ? 'new' : null} onClose={() => setMaking(undefined)} />
          <NewArtifactDialog {...dialog('artifact')} />
          <AddKnowledgeDialog
            adding={making === 'knowledge' ? { mode: 'text' } : null}
            onClose={() => setMaking(undefined)}
          />
          <AgentFileDialog {...dialog('agent-file')} file={agentFile} />
          <SkillFileDialog {...dialog('skill-file')} file={skillFile} />
        </>
      )}
      {tab === 'knowledge' && <KnowledgeTab />}
      {tab === 'artifacts' && (
        <div className={body}>
          <ArtifactsTab library={browsing} />
        </div>
      )}
    </div>
  )
}

/** The shop's own or prebuilt ones, under the Agents, Skills and Artifacts tabs: a quiet two-way switch with counts. */
function Views({
  tab,
  names,
  browsing,
  counts,
}: {
  tab: AgentsPageTab
  names: { yours: string; name: string }
  browsing: boolean
  counts: { yours: number; library: number }
}) {
  const base = tab === 'agents' ? {} : { tab }
  const items = [
    { label: names.yours, count: counts.yours, search: base, on: !browsing },
    { label: names.name, count: counts.library, search: { ...base, view: 'browse' as const }, on: browsing },
  ]
  return (
    <nav aria-label={`${names.yours} or prebuilt`} className="flex rounded-lg bg-muted p-0.5">
      {items.map((i) => (
        <Link
          key={i.label}
          to="/agents"
          search={i.search}
          aria-current={i.on ? 'page' : undefined}
          className={cn(
            'flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors',
            i.on ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {i.label}
          <span className="text-xs font-normal text-muted-foreground tabular-nums">{i.count}</span>
        </Link>
      ))}
    </nav>
  )
}

/** The header's one way to add something: an agent, a skill, an artifact or knowledge, made here or from a file. */
function NewMenu({ onPick }: { onPick: (thing: NewThing) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Plus data-icon="inline-start" />
          New
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem onSelect={() => onPick('agent')}>
          <Bot />
          Agent
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('skill')}>
          <PenLine />
          Skill
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('artifact')}>
          <ClipboardList />
          Artifact
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('knowledge')}>
          <BookOpen />
          Knowledge
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('agent-file')}>
          <FileUp />
          Agent from a file
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('skill-file')}>
          <FileUp />
          Skill from a file
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Is the AI doing well: who is working now, how much it handles alone, whether its tests pass, and its spend. */
function Overview({ agents }: { agents: AgentSummary[] }) {
  const { data } = useQuery(agentsOverviewQuery)
  const working = agents.filter((a) => a.working && !a.paused)
  if (!data) return <Skeleton className="mx-4 my-3 h-20 rounded-[10px] md:mx-6" />
  const { chats, handed, tests, spentUsd, limitUsd } = data
  const stats: Stat[] = [
    {
      label: 'Working now',
      value: working.length,
      hint: working.length ? working.map((a) => a.name).join(', ') : 'All quiet',
    },
    {
      label: 'Handled alone, 7 days',
      value: chats ? `${Math.round((100 * (chats - handed)) / chats)}%` : '–',
      aside: chats ? `of ${chats.toLocaleString('en')} chats` : undefined,
      hint: chats ? `${handed.toLocaleString('en')} handed to you` : 'No chats yet',
    },
    {
      label: 'Tests passing',
      value: tests.ran ? `${tests.passed} of ${tests.ran}` : '–',
      hint: !tests.ran ? 'No tests yet' : tests.passed < tests.ran ? `${tests.ran - tests.passed} failing` : 'All pass',
      tone: tests.passed < tests.ran ? 'danger' : undefined,
    },
    {
      label: 'Spent this month',
      value: formatUsd(spentUsd),
      aside: limitUsd === null ? undefined : `of ${formatUsd(limitUsd)}`,
      hint: limitUsd === null ? 'No limit' : undefined,
      chart: limitUsd ? <Meter value={spentUsd / limitUsd} /> : undefined,
    },
  ]
  return <StatStrip stats={stats} className="mx-0 mt-0 rounded-none border-x-0 border-t-0 md:mx-0" />
}

/** How much of the limit is used: ink while there is room, red once it is reached. */
function Meter({ value }: { value: number }) {
  const used = Math.min(1, Math.max(0, value))
  return (
    <span className="flex h-1 w-20 overflow-hidden rounded-full bg-muted">
      <span
        className={cn('rounded-full', used >= 1 ? 'bg-destructive' : 'bg-foreground')}
        style={{ width: `${used * 100}%` }}
      />
    </span>
  )
}

/**
 * The agents as cards, like folders in a drive: who talks to customers, then who works for you. Each card says what it
 * does, how its week went, whether it's on, where it works and its cost this month, and opens the agent.
 */
function AgentCards() {
  const { data: agents, isPending } = useQuery(agentsQuery)
  if (isPending || !agents) return <Skeleton className="mx-4 mt-4 h-40 rounded-[10px] md:mx-6" />
  const groups = (Object.keys(GROUPS) as AgentSummary['kind'][])
    .map((kind) => ({ kind, agents: agents.filter((a) => a.kind === kind) }))
    .filter((g) => g.agents.length)
  return (
    <div className="flex flex-col gap-7 px-4 pt-4 pb-12 md:px-6">
      {groups.map((g) => (
        <section key={g.kind} aria-labelledby={`agents-${g.kind}`} className="flex flex-col gap-2.5">
          <h2 id={`agents-${g.kind}`} className="font-medium text-foreground">
            {GROUPS[g.kind]}{' '}
            <span className="text-xs font-normal text-muted-foreground tabular-nums">{g.agents.length}</span>
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {g.agents.map((a) => (
              <li key={a.id}>
                <AgentCard agent={a} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function AgentCard({ agent: a }: { agent: AgentSummary }): ReactNode {
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: a.id }}
      className="flex h-full flex-col gap-3 rounded-[10px] border p-3.5 transition-colors hover:bg-accent/40"
    >
      <span className="flex items-start gap-3">
        <AgentAvatar agentKey={a.id} icon={a.icon} size="xl" working={a.working && !a.paused} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 font-medium text-foreground">
            <span className="truncate">{a.name}</span>
            {a.builtIn && <BuiltIn />}
          </span>
          <span className="line-clamp-2 text-muted-foreground">{a.job}</span>
        </span>
      </span>
      <span className={cn('truncate', a.week.startsWith('Not ') ? 'text-muted-foreground' : 'text-foreground')}>
        {a.week}
      </span>
      <span className="mt-auto flex items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground">
        <Status on={a.on} paused={a.paused} working={a.working} draft={a.status === 'draft'} />
        {a.where && (
          <>
            <span aria-hidden>·</span>
            <span className="min-w-0 truncate">{a.where}</span>
          </>
        )}
        <span className="ms-auto shrink-0 tabular-nums">{formatUsd(a.costUsd)}</span>
      </span>
    </Link>
  )
}

const GROUPS: Record<AgentSummary['kind'], string> = { customer: 'Talks to customers', owner: 'Works for you' }

export function Status({
  on,
  paused,
  working,
  draft,
}: {
  on: boolean
  paused?: boolean
  working?: boolean
  draft?: boolean
}) {
  const live = working && !paused
  return (
    <span className={cn('inline-flex items-center gap-1.5', on ? 'text-foreground' : 'text-muted-foreground')}>
      <span className="relative flex size-1.5">
        {live && <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60" />}
        <span className={cn('relative size-1.5 rounded-full', on ? 'bg-success' : 'bg-faint-foreground')} />
      </span>
      {draft ? 'Draft' : paused ? 'Paused' : live ? 'Working now' : on ? 'On' : 'Off'}
    </span>
  )
}
