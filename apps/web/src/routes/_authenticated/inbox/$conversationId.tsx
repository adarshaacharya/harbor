import { createFileRoute } from '@tanstack/react-router'
import { ConversationView } from '@/features/inbox/conversation-view'

export const Route = createFileRoute('/_authenticated/inbox/$conversationId')({
  component: ConversationView,
})
