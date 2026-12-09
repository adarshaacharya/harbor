import type { AgentSummary } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SettingsAiPermissions } from '@/features/settings/ai-permissions'
import { useAbility } from '@/hooks/use-ability'
import { learningsQuery } from '@/lib/api'
import { Status } from '.'
import { Overview, PauseButton } from './agent-parts'
import { AgentScreen, AgentSkills, Details, FixedIdentity, SidePanel } from './agent-screen'
import { Personality } from './ai-profile'
import type { AgentPanel } from './meta'
import { PlaygroundChat } from './playground'
import { Practice } from './practice'
import { SalesMemory } from './sales-memory'
import { BuiltInInstructions } from './settings'
import { SalesTools } from './tools'
import { TrialCard, Versions } from './trial'
import { BuiltIn, WakesOn } from './wakes-on'

/**
 * The Sales agent: how it talks, its rules and what it never discusses, what it can do, where it answers, its skills
 * and cost on the left; Try it on the right. Memory, Activity and Practice chats open beside the page.
 */
export function SalesAgentScreen({ agent, panel: initial }: { agent: AgentSummary; panel?: AgentPanel }) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [panel, setPanel] = useState<AgentPanel | undefined>(initial)
  const { data: waiting = [] } = useQuery(learningsQuery('proposed'))
  const open = (p: AgentPanel) => (o: boolean) => setPanel(o ? p : undefined)
  return (
    <AgentScreen
      agent={agent}
      identity={<FixedIdentity agent={agent} end={<BuiltIn />} />}
      actions={
        <>
          <Status on={agent.on} paused={agent.paused} working={agent.working} />
          {canEdit && <PauseButton paused={agent.paused} />}
          <Button size="sm" variant="outline" onClick={() => setPanel('memory')}>
            Memory
            {waiting.length > 0 && (
              <span className="rounded-full bg-ai-soft px-1.5 text-[11px] text-ai tabular-nums">{waiting.length}</span>
            )}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setPanel('activity')}>
            Activity
          </Button>
          {canEdit && (
            <Button size="sm" variant="outline" className="max-md:hidden" onClick={() => setPanel('practice')}>
              Practice chats
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => setPanel('versions')}>
              Versions
            </Button>
          )}
        </>
      }
      aside={{ label: 'Try it', content: <PlaygroundChat /> }}
    >
      <TrialCard agent={agent} />
      <Personality agent={agent} />
      <SalesTools />
      <SettingsAiPermissions />
      <WakesOn agent={agent} />
      <AgentSkills agent={agent} />
      <Details agent={agent} />
      <BuiltInInstructions agent={agent} />
      <SidePanel open={panel === 'memory'} onOpenChange={open('memory')} title="Memory">
        <SalesMemory />
      </SidePanel>
      <SidePanel open={panel === 'activity'} onOpenChange={open('activity')} title="Activity">
        <Overview id={agent.id} />
      </SidePanel>
      <SidePanel open={panel === 'versions'} onOpenChange={open('versions')} title="Versions">
        <Versions id={agent.id} />
      </SidePanel>
      {canEdit && <Practice open={panel === 'practice'} onOpenChange={open('practice')} />}
    </AgentScreen>
  )
}
