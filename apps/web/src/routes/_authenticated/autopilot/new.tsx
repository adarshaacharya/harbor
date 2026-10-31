import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { NewRoutinePage } from '@/features/routines/new-routine-page'

export const Route = createFileRoute('/_authenticated/autopilot/new')({
  // A template to start from, by key; blank when left out.
  validateSearch: z.object({ template: z.string().optional(), agent: z.string().max(60).optional() }),
  component: function NewRoutineRoute() {
    const { template, agent } = Route.useSearch()
    return <NewRoutinePage templateKey={template} agent={agent} />
  },
})
