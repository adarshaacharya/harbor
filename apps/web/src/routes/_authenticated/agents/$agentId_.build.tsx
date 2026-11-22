import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AgentBuilderPage } from '@/features/agents/builder'

// Building an agent by chatting with the Agent Architect; `prompt` is the start screen's description, sent first.
export const Route = createFileRoute('/_authenticated/agents/$agentId_/build')({
  validateSearch: z.object({ prompt: z.string().max(2000).optional() }),
  component: function AgentBuildRoute() {
    const { agentId } = Route.useParams()
    const { prompt } = Route.useSearch()
    return <AgentBuilderPage key={agentId} agentKey={agentId} prompt={prompt} />
  },
})
