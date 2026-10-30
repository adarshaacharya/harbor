import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { RoutinePage } from '@/features/routines/routine-page'

export const Route = createFileRoute('/_authenticated/autopilot/$routineId')({
  validateSearch: z.object({
    /** "setup" edits the automation in place; otherwise its runs or customers. */
    view: z.enum(['setup']).optional(),
    // The run shown in full; the latest when left out.
    run: z.string().optional(),
  }),
  component: function RoutineRoute() {
    const { routineId } = Route.useParams()
    const { run, view } = Route.useSearch()
    return <RoutinePage routineId={routineId} runId={run} view={view ?? 'activity'} />
  },
})
