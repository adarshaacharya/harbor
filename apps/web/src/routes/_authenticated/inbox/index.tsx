import { createFileRoute } from '@tanstack/react-router'
import { InboxEmptyState } from '@/features/inbox/inbox-layout'

export const Route = createFileRoute('/_authenticated/inbox/')({
  component: InboxEmptyState,
})
