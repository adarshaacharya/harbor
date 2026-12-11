import { createFileRoute } from '@tanstack/react-router'
import { SavedReportPage } from '@/features/reports/saved-report-page'

export const Route = createFileRoute('/_authenticated/reports/saved/$reportId')({
  component: function SavedReportRoute() {
    const { reportId } = Route.useParams()
    return <SavedReportPage reportId={reportId} />
  },
})
