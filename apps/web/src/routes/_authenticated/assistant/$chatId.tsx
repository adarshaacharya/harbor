import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AssistantPage } from '@/features/assistant/assistant-page'

export const Route = createFileRoute('/_authenticated/assistant/$chatId')({
  // The agent a new chat talks to (the operations agent when left out).
  validateSearch: z.object({ agent: z.string().max(60).optional().catch(undefined) }),
  component: AskRoute,
})

function AskRoute() {
  const { chatId } = Route.useParams()
  const { agent } = Route.useSearch()
  return <AssistantPage chatId={chatId} agent={agent} />
}
