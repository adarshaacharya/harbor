import { createFileRoute } from '@tanstack/react-router'
import { RunPage } from '@/features/routines/run-page'

// One routine run, read like a chat.
export const Route = createFileRoute('/_authenticated/routines/$routineId_/runs/$runId')({
  component: function RunRoute() {
    const { runId } = Route.useParams()
    return <RunPage runId={runId} />
  },
})
