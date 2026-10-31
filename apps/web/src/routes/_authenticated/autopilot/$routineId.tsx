import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { RoutinePage } from '@/features/routines/routine-page'

export const Route = createFileRoute('/_authenticated/autopilot/$routineId')({
  validateSearch: z.object({
    /** "setup" edits the automation in place; otherwise its runs or customers. */
    view: z.enum(['setup']).optional(),
    // The run shown in full; the latest when left out.
    run: z.string().optional(),
  }),
  // Runs have their own page now; older links named one with ?run=.
  beforeLoad: ({ params, search }) => {
    if (search.run)
      throw redirect({ to: '/autopilot/$routineId/runs/$runId', params: { ...params, runId: search.run } })
  },
  component: function RoutineRoute() {
    const { routineId } = Route.useParams()
    const { view } = Route.useSearch()
    return <RoutinePage routineId={routineId} view={view ?? 'activity'} />
  },
})
