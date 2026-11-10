import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AskPage } from '@/features/assistant/ask-page'

export const Route = createFileRoute('/_authenticated/ask/$chatId')({
  // The agent a new chat talks to (the operations agent when left out).
  validateSearch: z.object({ agent: z.string().max(60).optional().catch(undefined) }),
  component: AskRoute,
})

function AskRoute() {
  const { chatId } = Route.useParams()
  const { agent } = Route.useSearch()
  return <AskPage chatId={chatId} agent={agent} />
}
