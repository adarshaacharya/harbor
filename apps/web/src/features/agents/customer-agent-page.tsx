import { type AgentSummary, formatUsd, type Playbook } from '@omni/shared'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { MessageSquareText, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { AgentAvatar } from '@/components/agents/agent-avatar'
import { PageHeader } from '@/components/layout/page-header'
import { Button } from '@/components/ui/button'
import { AttachDialog, PlaybookDialog } from '@/features/settings/playbooks'
import { useAbility } from '@/hooks/use-ability'
import { playbooksQuery } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Status } from '.'
import { Playground, PlaygroundChat } from './playground'
import { AgentInstructions, GoLiveButton, LimitValue, ModelValue, NeverRules } from './settings'
import { Testers } from './testers'
import { CustomerTools } from './tools'

/**
 * A customer agent the owner made, on one screen (Manifest's agent card): when it answers, its steps, when it hands
 * over, what it never does, its tools and skills on the left; a test chat on the right to try it as you change it.
 * `identity` and `menu` come from the agent page, which has them for every agent.
 */
export function CustomerAgentScreen({
  agent,
  identity,
  menu,
}: {
  agent: AgentSummary
  identity: ReactNode
  menu: ReactNode
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [trying, setTrying] = useState(false)
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <PageHeader
        title={agent.name}
        back={{ to: '/agents', label: 'Agents' }}
        actions={
          <>
            <Status on={agent.on} paused={agent.paused} working={agent.working} draft={agent.status === 'draft'} />
            {canEdit && (
              <Button size="sm" variant="ghost" asChild className="max-md:hidden">
                <Link to="/agents/$agentId/build" params={{ agentId: agent.id }}>
                  Change it by chatting
                </Link>
              </Button>
            )}
            {canEdit && <GoLiveButton agent={agent} />}
            {canEdit && menu}
          </>
        }
      />
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="flex max-w-3xl flex-col gap-8 px-4 pt-5 pb-16 md:px-6">
            <div className="flex items-start gap-3">
              <AgentAvatar agentKey={agent.id} icon={agent.icon} size="xl" />
              <div className="min-w-0 flex-1">{identity}</div>
              <Button size="sm" variant="outline" className="lg:hidden" onClick={() => setTrying(true)}>
                <MessageSquareText data-icon="inline-start" />
                Try it
              </Button>
            </div>
            <AgentInstructions
              key={[...agent.steps, '|', ...agent.handOver, '|', agent.topics].join('\n')}
              agent={agent}
            />
            <NeverRules key={agent.neverRules.join('|')} agent={agent} />
            <CustomerTools agent={agent} />
            <AgentSkills agent={agent} />
            {agent.status === 'draft' && (
              <div className="max-w-3xl">
                <Testers agent={agent} canEdit={canEdit} />
              </div>
            )}
            <Details agent={agent} />
          </div>
        </div>
        <aside aria-label="Try it" className="hidden w-[380px] shrink-0 flex-col border-s bg-sidebar/40 lg:flex">
          <div className="flex h-11 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">
            Try it
          </div>
          <PlaygroundChat agentKey={agent.id} />
        </aside>
      </div>
      <Playground open={trying} onOpenChange={setTrying} agentKey={agent.id} name={agent.name} />
    </div>
  )
}

/** The skills it follows, each a link to the library, and attaching one (or writing a new one for it). */
function AgentSkills({ agent }: { agent: AgentSummary }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const { data: playbooks = [] } = useQuery(playbooksQuery)
  const skills = playbooks.filter((p) => p.agents.includes(agent.id))
  const others = playbooks.filter((p) => !p.agents.includes(agent.id))
  const [attaching, setAttaching] = useState(false)
  const [editing, setEditing] = useState<Playbook | 'new' | null>(null)
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-foreground">Skills</h3>
        {canEdit && (
          <Button size="sm" variant="ghost" onClick={() => setAttaching(true)}>
            <Plus data-icon="inline-start" />
            Attach
          </Button>
        )}
      </div>
      {skills.length ? (
        <ul className="divide-y rounded-[10px] border">
          {skills.map((p) => (
            <li key={p.id}>
              <Link
                to="/agents"
                search={{ tab: 'skills', skill: p.id }}
                className="flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50"
              >
                <span className={cn('font-medium text-foreground', !p.enabled && 'text-muted-foreground line-through')}>
                  {p.name}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{p.trigger}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">None yet.</p>
      )}
      <PlaybookDialog value={editing} agent={agent.id} onClose={() => setEditing(null)} />
      <AttachDialog
        open={attaching}
        onOpenChange={setAttaching}
        agent={agent.id}
        skills={others}
        onNew={() => {
          setAttaching(false)
          setEditing('new')
        }}
      />
    </section>
  )
}

/** Its model, what it cost this month and its own limit. */
function Details({ agent }: { agent: AgentSummary }) {
  const cap = agent.monthlyLimitUsd ?? agent.shopLimitUsd
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-semibold text-foreground">Model and cost</h3>
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2.5 rounded-[10px] border p-3.5">
        <dt className="text-muted-foreground">Model</dt>
        <dd className="min-w-0">
          <ModelValue agent={agent} field="model" />
        </dd>
        <dt className="text-muted-foreground">This month</dt>
        <dd className="text-foreground tabular-nums">
          {formatUsd(agent.costUsd)}
          {cap !== null && (
            <span className="text-muted-foreground">
              {' '}
              of {agent.monthlyLimitUsd !== null ? 'its' : 'the shop’s'} {formatUsd(cap)}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">Limit</dt>
        <dd className="min-w-0">
          <LimitValue agent={agent} />
        </dd>
      </dl>
    </section>
  )
}
