import { createFileRoute } from '@tanstack/react-router'
import { ApprovePage } from '@/features/goals/approve-page'

// One held draft or action, where a phone notification opens.
export const Route = createFileRoute('/_authenticated/approve/$approvalId')({
  component: function ApproveRoute() {
    const { approvalId } = Route.useParams()
    return <ApprovePage approvalId={approvalId} />
  },
})
