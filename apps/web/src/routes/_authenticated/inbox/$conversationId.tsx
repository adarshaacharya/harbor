import { createFileRoute } from '@tanstack/react-router'
import { ConversationView, preloadChat } from '@/features/inbox/conversation-view'

export const Route = createFileRoute('/_authenticated/inbox/$conversationId')({
  loader: ({ context, params }) => preloadChat(context.queryClient, params.conversationId),
  component: ConversationView,
})
