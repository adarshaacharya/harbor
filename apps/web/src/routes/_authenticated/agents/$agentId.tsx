import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AgentPage } from '@/features/agents/agent-page'
import { AGENT_TABS } from '@/features/agents/meta'

// Agents the owner made have their own keys, so any key opens; the page says when there's no such agent.
export const Route = createFileRoute('/_authenticated/agents/$agentId')({
  validateSearch: z.object({ tab: z.enum(AGENT_TABS).optional().catch(undefined) }),
  component: AgentPage,
})
