import type { AgentSummary } from '@harbor/shared'
import { Link, useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { SavedChat, type Surface } from '@/features/assistant/assistant-sheet'
import type { Attachment } from '@/features/assistant/files'
import { useAbility } from '@/hooks/use-ability'
import { Status } from '.'
import { InstructionsHistory, Overview } from './agent-parts'
import { AgentScreen, AgentSkills, Details, FixedIdentity, SidePanel } from './agent-screen'
import { AgentMemory } from './memory'
import type { AgentPanel } from './meta'
import { AgentInstructions, BuiltInInstructions } from './settings'
import { TeamTools } from './tools'
import { BuiltIn, WakesOn } from './wakes-on'

/**
 * An agent that works for the team (the Operations agent, or one the owner made): its steps, its jobs and what wakes
 * it, its tools, skills and cost on the left; a chat with it on the right, the same as Ask. Memory and Activity open
 * beside the page.
 */
export function TeamAgentScreen({
  agent,
  identity,
  menu,
  panel: initial,
}: {
  agent: AgentSummary
  /** For agents the owner made, which can be renamed and removed. */
  identity?: ReactNode
  menu?: ReactNode
  panel?: AgentPanel
}) {
  const canEdit = useAbility().can('update', 'Workspace')
  const [panel, setPanel] = useState<AgentPanel | undefined>(initial)
  const failed = agent.needs.length
  const open = (p: AgentPanel) => (o: boolean) => setPanel(o ? p : undefined)
  return (
    <AgentScreen
      agent={agent}
      identity={identity ?? <FixedIdentity agent={agent} end={<BuiltIn />} />}
      actions={
        <>
          <Status on={agent.on} paused={agent.paused} working={agent.working} />
          <Button size="sm" variant="outline" onClick={() => setPanel('memory')}>
            Memory
          </Button>
          <Button size="sm" variant="outline" onClick={() => setPanel('activity')}>
            Activity
            {failed > 0 && (
              <span className="rounded-full bg-destructive/10 px-1.5 text-[11px] text-destructive">
                {agent.needs[0]?.label}
              </span>
            )}
          </Button>
          {canEdit && (
            <Button size="sm" asChild>
              <Link to="/routines/new" search={{ agent: agent.id }}>
                <Plus data-icon="inline-start" />
                New job
              </Link>
            </Button>
          )}
          {canEdit && menu}
        </>
      }
      aside={{ label: 'Chat', content: <AgentChat agentKey={agent.id} /> }}
    >
      <AgentInstructions key={agent.steps.join('\n')} agent={agent} />
      <WakesOn agent={agent} />
      <TeamTools agent={agent} />
      <AgentSkills agent={agent} />
      <Details agent={agent} />
      <BuiltInInstructions agent={agent} />
      <InstructionsHistory id={agent.id} />
      <SidePanel open={panel === 'memory'} onOpenChange={open('memory')} title="Memory">
        <AgentMemory agent={agent} />
      </SidePanel>
      <SidePanel open={panel === 'activity'} onOpenChange={open('activity')} title="Activity">
        <Overview id={agent.id} />
      </SidePanel>
    </AgentScreen>
  )
}

/** A chat with this agent beside its page: a new one each visit, saved like any chat with it (Ask's list has it). */
function AgentChat({ agentKey }: { agentKey: string }) {
  const navigate = useNavigate()
  const [chatId, setChatId] = useState<string>(() => crypto.randomUUID())
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const surface: Surface = {
    kind: 'panel',
    agent: agentKey,
    show: (id) => setChatId(id),
    resize: (id) => void navigate({ to: '/assistant/$chatId', params: { chatId: id } }),
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SavedChat
        key={chatId}
        id={chatId}
        surface={surface}
        text={text}
        setText={setText}
        files={files}
        setFiles={setFiles}
      />
    </div>
  )
}
