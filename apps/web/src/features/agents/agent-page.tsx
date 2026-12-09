import { type AgentId, isBuiltInAgent } from '@harbor/shared'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { PageHeader } from '@/components/layout/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { agentsQuery } from '@/lib/api'
import { AgentMenu, Identity } from './agent-parts'
import { CustomerAgentScreen } from './customer-agent-page'
import { AGENT_META, panelOf } from './meta'
import { SalesAgentScreen } from './sales-agent-page'
import { TeamAgentScreen } from './team-agent-page'

const route = getRouteApi('/_authenticated/agents/$agentId')

/**
 * One agent on one screen (Manifest's agent card): what shapes it on the left, a chat beside it on the right. The
 * Sales agent, customer agents the owner made and the team's agents each show what they have. `?tab=memory` or
 * `?tab=activity` (links from before, and from the AI) open those beside the page.
 */
export function AgentPage() {
  const { agentId } = route.useParams()
  const { tab } = route.useSearch()
  const id = agentId as AgentId
  const { data: agents, isPending } = useQuery(agentsQuery)
  const agent = agents?.find((a) => a.id === id)
  const panel = panelOf(tab)
  if (!agent) {
    const name = isBuiltInAgent(id) ? AGENT_META[id].name : 'Agent'
    return (
      <div className="flex min-h-0 flex-1 flex-col text-[13px]">
        <PageHeader title={name} back={{ to: '/agents', label: 'Agents' }} />
        {isPending ? (
          <Skeleton className="mx-4 mt-5 h-80 max-w-3xl rounded-xl md:mx-6" />
        ) : (
          <p className="px-4 py-10 text-muted-foreground md:px-6">No such agent. It may have been removed.</p>
        )}
      </div>
    )
  }
  if (id === 'sales') return <SalesAgentScreen agent={agent} panel={panel} />
  const custom = !agent.builtIn
  const identity = custom ? <Identity agent={agent} /> : undefined
  const menu = custom ? <AgentMenu id={id} name={agent.name} /> : undefined
  if (agent.kind === 'customer')
    return <CustomerAgentScreen agent={agent} identity={identity} menu={menu} panel={panel} />
  return <TeamAgentScreen agent={agent} identity={identity} menu={menu} panel={panel} />
}
