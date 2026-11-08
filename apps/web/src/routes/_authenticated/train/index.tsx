import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

// The old Train page: skills and knowledge are in the Agents library, the rest on the sales agent's page (Memory, Instructions).
export const Route = createFileRoute('/_authenticated/train/')({
  validateSearch: z.object({
    tab: z.enum(['suggestions', 'skills', 'knowledge', 'personality']).optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.tab === 'skills' || search.tab === 'knowledge')
      throw redirect({ to: '/agents', search: { tab: search.tab } })
    throw redirect({
      to: '/agents/$agentId',
      params: { agentId: 'sales' },
      search: { tab: search.tab === 'personality' ? 'instructions' : 'memory' },
    })
  },
})
