import { type AgentSummary, formatUsd } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { Fragment } from 'react'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { SettingsKnowledge } from '@/features/settings/knowledge'
import { SettingsPlaybooks } from '@/features/settings/playbooks'
import { useAbility } from '@/hooks/use-ability'
import { agentsQuery, knowledgeQuery, playbooksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { ShopBasics } from './ai-profile'
import { LibraryButton } from './library'
import type { LibraryTab } from './meta'
import { NewAgentButton } from './new-agent'
import { SuggestSetupButton } from './setup'
import { BuiltIn } from './wakes-on'

/**
 * The AI that works in the shop, one row per agent: what it does, when it works, its last 7 days and its cost
 * this month. Open one to change how it works.
 */
export function AgentsPage() {
  const { tab = 'agents', skill } = getRouteApi('/_authenticated/agents/').useSearch()
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const { data: knowledge = [] } = useQuery(knowledgeQuery)
  const tabs: { id: LibraryTab; label: string; count?: number }[] = [
    { id: 'agents', label: 'Agents' },
    { id: 'skills', label: 'Skills', count: playbooks.length },
    { id: 'knowledge', label: 'Knowledge', count: knowledge.length },
  ]
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[13px]">
      <PageHeader
        title="Agents"
        description="The AI that works in your shop, and the skills and knowledge it shares."
      />
      <nav aria-label="Agents" className="flex shrink-0 gap-5 border-b px-4 md:px-6">
        {tabs.map((t) => (
          <Link
            key={t.id}
            to="/agents"
            search={t.id === 'agents' ? {} : { tab: t.id }}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
              tab === t.id
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {!!t.count && (
              <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground tabular-nums">
                {t.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div className="px-4 pt-5 pb-12 md:px-6">
        {tab === 'agents' && <AgentList />}
        {tab === 'skills' && (
          <div className="max-w-5xl">
            <SettingsPlaybooks openSkill={skill} />
          </div>
        )}
        {tab === 'knowledge' && (
          <div className="flex max-w-5xl flex-col gap-6">
            <ShopBasics />
            <SettingsKnowledge />
          </div>
        )}
      </div>
    </div>
  )
}

function AgentList() {
  const { data: agents, isPending } = useQuery(agentsQuery)
  const canEdit = useAbility().can('update', 'Workspace')
  return (
    <div className="flex max-w-5xl flex-col gap-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <p className="text-muted-foreground">The AI that works in your shop. Open one to change how it works.</p>
        {canEdit && (
          <div className="flex items-center gap-2">
            <SuggestSetupButton />
            <LibraryButton />
            <NewAgentButton />
          </div>
        )}
      </div>
      {isPending || !agents ? (
        <Skeleton className="h-56 rounded-xl" />
      ) : (
        // A table on desktop; on phones each agent is a row with its details under its name.
        <div className="rounded-xl border md:overflow-x-auto">
          <div className="md:min-w-[680px]">
            <div className="hidden grid-cols-[minmax(0,2.4fr)_minmax(0,1.3fr)_minmax(0,1.6fr)_90px_80px] gap-3 border-b bg-sidebar px-4 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase md:grid">
              <span>Agent</span>
              <span>Triggers</span>
              <span>Last 7 days</span>
              <span>This month</span>
              <span>Status</span>
            </div>
            {agents.map((a, i) => {
              // One heading per kind: the agents that talk to customers, then the ones that work for the team.
              const group = a.kind !== agents[i - 1]?.kind && GROUPS[a.kind]
              return (
                <Fragment key={a.id}>
                  {group && (
                    <div className="border-b bg-muted/30 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                      {group}
                    </div>
                  )}
                  <Link
                    to="/agents/$agentId"
                    params={{ agentId: a.id }}
                    className="flex items-center gap-3 border-b px-4 py-3.5 md:grid md:grid-cols-[minmax(0,2.4fr)_minmax(0,1.3fr)_minmax(0,1.6fr)_90px_80px] transition-colors last:border-b-0 hover:bg-accent/60"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <AgentAvatar agentKey={a.id} name={a.name} size="lg" working={a.working && !a.paused} />
                      <span className="flex min-w-0 flex-col">
                        <span className="flex items-center gap-2 font-medium text-foreground">
                          {a.name}
                          {a.builtIn && <BuiltIn />}
                        </span>
                        <span className="truncate text-muted-foreground">{a.job}</span>
                        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground md:hidden">
                          <Status on={a.on} paused={a.paused} working={a.working} draft={a.status === 'draft'} />
                          <span aria-hidden>·</span>
                          <span className="truncate">{a.where}</span>
                          <span aria-hidden>·</span>
                          <span className="shrink-0 tabular-nums">{formatUsd(a.costUsd)}</span>
                        </span>
                      </span>
                    </span>
                    <span className="truncate text-muted-foreground max-md:hidden">{a.where}</span>
                    <span className="truncate text-foreground max-md:hidden">{a.week}</span>
                    <span className="text-foreground tabular-nums max-md:hidden">{formatUsd(a.costUsd)}</span>
                    <span className="max-md:hidden">
                      <Status on={a.on} paused={a.paused} working={a.working} draft={a.status === 'draft'} />
                    </span>
                  </Link>
                </Fragment>
              )
            })}
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        All agents share your products, knowledge and customers. Keys and connectors are in Settings.
      </p>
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
    <span className={cn('inline-flex items-center gap-1.5 font-medium', on ? 'text-success' : 'text-muted-foreground')}>
      <span className="relative flex size-1.5">
        {live && <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60" />}
        <span className={cn('relative size-1.5 rounded-full', on ? 'bg-success' : 'bg-faint-foreground')} />
      </span>
      {draft ? 'Draft' : paused ? 'Paused' : live ? 'Working now' : on ? 'On' : 'Off'}
    </span>
  )
}
