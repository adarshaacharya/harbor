import { createFileRoute } from '@tanstack/react-router'
import { AgentBuilderStart } from '@/features/agents/builder'

// A new agent, described in the owner's own words and built by the Agent Architect.
export const Route = createFileRoute('/_authenticated/agents/new')({
  component: AgentBuilderStart,
})
