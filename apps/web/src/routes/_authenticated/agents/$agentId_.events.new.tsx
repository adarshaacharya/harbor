import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { NewRoutinePage } from '@/features/routines/new-routine-page'

// What an agent does when something happens, made from its Triggers tab.
export const Route = createFileRoute('/_authenticated/agents/$agentId_/events/new')({
  validateSearch: z.object({ template: z.string().optional() }),
  component: function NewAgentEventRoute() {
    const { agentId } = Route.useParams()
    const { template } = Route.useSearch()
    return <NewRoutinePage templateKey={template} agent={agentId} mode="event" />
  },
})
