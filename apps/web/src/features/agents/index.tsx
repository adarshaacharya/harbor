import { type AgentSummary, formatUsd } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { Fragment } from 'react'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { type Stat, StatStrip } from '@/components/data/stat-strip'
import { PageHeader } from '@/components/layout/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { SettingsKnowledge } from '@/features/settings/knowledge'
import { SettingsPlaybooks } from '@/features/settings/playbooks'
import { useAbility } from '@/hooks/use-ability'
import { agentsOverviewQuery, agentsQuery, knowledgeQuery, playbooksQuery, testChatsQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Abilities } from './abilities'
import { useAgentFile } from './agent-file'
import { ShopBasics } from './ai-profile'
import { ArtifactsTab } from './artifacts/tab'
import { DiscoveryTab } from './discovery-tab'
import { WhatTheAiKnows } from './knows'
import type { AgentsPageTab } from './meta'
import { NewAgentButton } from './new-agent'
import { SuggestSetupButton } from './setup'
import { TestTab } from './test-tab'
import { BuiltIn } from './wakes-on'

/**
 * The AI that works in the shop: how it is doing at a glance, then one row per agent with what it does, where it
 * works, its last 7 days and its cost this month. Open one to change how it works.
 */
export function AgentsPage() {
  const { tab: asked = 'agents', skill } = getRouteApi('/_authenticated/agents/').useSearch()
  // The Library is the abilities on the Agents tab now; old links land there.
  const tab = asked === 'library' ? 'agents' : asked
  const { data: agents = [] } = useQuery(agentsQuery)
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const { data: tests = [] } = useQuery(testChatsQuery)
  const failing = tests.filter((t) => t.last && !t.last.passed).length
  const canEdit = useAbility().can('update', 'Workspace')
  const agentFile = useAgentFile()
  const tabs: { id: AgentsPageTab; label: string; count?: number }[] = [
    { id: 'agents', label: 'Agents', count: agents.length },
    { id: 'test', label: 'Test', count: failing },
    { id: 'discovery', label: 'Discovery' },
    { id: 'skills', label: 'Skills', count: playbooks.length },
    { id: 'artifacts', label: 'Artifacts' },
    { id: 'knowledge', label: 'Knowledge', count: knowledge.length },
  ]
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Agents"
        description="The AI that works in your shop, and the skills and knowledge it shares."
        actions={
          canEdit && (
            <>
              <SuggestSetupButton />
              {agentFile.button}
              <NewAgentButton />
            </>
          )
        }
      />
      <nav aria-label="Agents" className="flex shrink-0 gap-5 border-b px-4 md:px-6">
        {tabs.map((t) => (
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
            {!!t.count && <span className="text-xs font-normal text-muted-foreground tabular-nums">{t.count}</span>}
          </Link>
        ))}
      </nav>
      {tab === 'agents' && (
        <>
          <Overview agents={agents} />
          {/* An agent file dropped on the list is added too. */}
          <AgentList only={(a) => a.id === 'sales'} head />
          {/* An agent file dropped on the abilities is added too. */}
          {canEdit ? agentFile.drop(<Abilities />) : <Abilities />}
          <AgentList only={(a) => a.kind === 'owner'} />
        </>
      )}
      {canEdit && agentFile.element}
      {tab === 'test' && <TestTab />}
      {tab === 'discovery' && <DiscoveryTab />}
      {tab === 'skills' && (
        <div className="max-w-5xl px-4 pt-5 pb-12 md:px-6">
          <SettingsPlaybooks openSkill={skill} />
        </div>
      )}
      {tab === 'artifacts' && <ArtifactsTab />}
      {tab === 'knowledge' && (
        <div className="flex max-w-5xl flex-col gap-6 px-4 pt-5 pb-12 md:px-6">
          <WhatTheAiKnows />
          <ShopBasics />
          <SettingsKnowledge />
        </div>
      )}
    </div>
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

const COLUMNS = 'md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.5fr)_80px_110px] md:gap-4'

/** Agents as rows: `only` picks which (the shop assistant, or the team's), `head` adds the column names. */
function AgentList({ only, head = false }: { only: (a: AgentSummary) => boolean; head?: boolean }) {
  const { data: all, isPending } = useQuery(agentsQuery)
  if (isPending || !all) return <Skeleton className="mx-4 mt-4 h-14 rounded-xl md:mx-6" />
  const agents = all.filter(only)
  return (
    <div className={head ? '' : 'pt-4 pb-12'}>
      {head && (
        <div
          className={cn(
            'hidden h-9 items-center border-b px-4 text-xs font-medium text-muted-foreground md:px-6',
            COLUMNS,
          )}
        >
          <span>Agent</span>
          <span>Works on</span>
          <span>Last 7 days</span>
          <span className="text-end">This month</span>
          <span>Status</span>
        </div>
      )}
      {agents.map((a, i) => {
        // One heading per kind: the agents that talk to customers, then the ones that work for the team.
        const group = a.kind !== agents[i - 1]?.kind && GROUPS[a.kind]
        return (
          <Fragment key={a.id}>
            {group && (
              <h2 className="border-b px-4 pt-5 pb-2 text-xs font-medium text-muted-foreground md:px-6">{group}</h2>
            )}
            <Link
              to="/agents/$agentId"
              params={{ agentId: a.id }}
              className={cn(
                'flex items-center gap-3 border-b px-4 py-3 transition-colors hover:bg-accent/60 md:h-14 md:items-center md:px-6 md:py-0',
                COLUMNS,
              )}
            >
              <span className="flex min-w-0 items-center gap-3">
                <AgentAvatar agentKey={a.id} icon={a.icon} size="lg" working={a.working && !a.paused} />
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    <span className="truncate">{a.name}</span>
                    {a.builtIn && <BuiltIn />}
                  </span>
                  <span className="truncate text-muted-foreground">{a.job}</span>
                  <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground md:hidden">
                    <Status on={a.on} paused={a.paused} working={a.working} draft={a.status === 'draft'} />
                    {a.where && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="truncate">{a.where}</span>
                      </>
                    )}
                    <span aria-hidden>·</span>
                    <span className="shrink-0 tabular-nums">{formatUsd(a.costUsd)}</span>
                  </span>
                </span>
              </span>
              <span className="truncate text-muted-foreground max-md:hidden">{a.where || '—'}</span>
              <span
                className={cn(
                  'truncate max-md:hidden',
                  a.week.startsWith('Not ') ? 'text-muted-foreground' : 'text-foreground',
                )}
              >
                {a.week}
              </span>
              <span className="text-end text-foreground tabular-nums max-md:hidden">{formatUsd(a.costUsd)}</span>
              <span className="max-md:hidden">
                <Status on={a.on} paused={a.paused} working={a.working} draft={a.status === 'draft'} />
              </span>
            </Link>
          </Fragment>
        )
      })}
    </div>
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
