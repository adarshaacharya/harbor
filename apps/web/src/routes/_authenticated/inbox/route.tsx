import { createFileRoute } from '@tanstack/react-router'
import { InboxLayout } from '@/features/inbox/inbox-layout'

export const Route = createFileRoute('/_authenticated/inbox')({
  component: InboxLayout,
})
