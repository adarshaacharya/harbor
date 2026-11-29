import type { AgentSummary } from '@omni/shared'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAbility } from '@/hooks/use-ability'
import { Status } from '.'
import { Overview } from './agent-parts'
import { AgentScreen, AgentSkills, Details, SidePanel } from './agent-screen'
import type { AgentPanel } from './meta'
import { PlaygroundChat } from './playground'
import { AgentInstructions, GoLiveButton, NeverRules } from './settings'
import { Testers } from './testers'
import { CustomerTools } from './tools'
import { TrialCard, Versions } from './trial'

/**
 * A customer agent the owner made: when it answers, its steps, when it hands over, what it never does, its tools and
 * skills on the left; Try it on the right to test it as you change it. Activity opens beside the page.
 */
export function CustomerAgentScreen({
  agent,
  identity,
  menu,
  panel: initial,
}: {
  agent: AgentSummary
  identity: ReactNode
  menu: ReactNode
  panel?: AgentPanel
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [panel, setPanel] = useState<AgentPanel | undefined>(initial)
  return (
    <AgentScreen
      agent={agent}
      identity={identity}
      actions={
        <>
          <Status on={agent.on} paused={agent.paused} working={agent.working} draft={agent.status === 'draft'} />
          <Button size="sm" variant="outline" onClick={() => setPanel('activity')}>
            Activity
          </Button>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => setPanel('versions')}>
              Versions
            </Button>
          )}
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
      aside={{ label: 'Try it', content: <PlaygroundChat agentKey={agent.id} /> }}
    >
      <TrialCard agent={agent} />
      <AgentInstructions key={[...agent.steps, '|', ...agent.handOver, '|', agent.topics].join('\n')} agent={agent} />
      <NeverRules key={agent.neverRules.join('|')} agent={agent} />
      <CustomerTools agent={agent} />
      <AgentSkills agent={agent} />
      {agent.status === 'draft' && <Testers agent={agent} canEdit={canEdit} />}
      <Details agent={agent} />
      <SidePanel
        open={panel === 'activity'}
        onOpenChange={(o) => setPanel(o ? 'activity' : undefined)}
        title="Activity"
      >
        <Overview id={agent.id} />
      </SidePanel>
      <SidePanel
        open={panel === 'versions'}
        onOpenChange={(o) => setPanel(o ? 'versions' : undefined)}
        title="Versions"
      >
        <Versions id={agent.id} />
      </SidePanel>
    </AgentScreen>
  )
}
