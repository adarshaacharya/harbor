import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AssistantPage } from '@/features/assistant/assistant-page'

export const Route = createFileRoute('/_authenticated/assistant/$chatId')({
  // The agent a new chat talks to (the operations agent when left out).
  // A question to start with in the message box (from a brief's "Ask the assistant").
  validateSearch: z.object({
    agent: z.string().max(60).optional().catch(undefined),
    draft: z.string().max(500).optional().catch(undefined),
  }),
  component: AskRoute,
})

function AskRoute() {
  const { chatId } = Route.useParams()
  const { agent, draft } = Route.useSearch()
  return <AssistantPage chatId={chatId} agent={agent} draft={draft} />
}
