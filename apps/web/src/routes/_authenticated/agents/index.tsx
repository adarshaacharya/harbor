import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AgentsPage } from '@/features/agents'
import { LIBRARY_TABS } from '@/features/agents/meta'

export const Route = createFileRoute('/_authenticated/agents/')({
  validateSearch: z.object({ tab: z.enum(LIBRARY_TABS).optional().catch(undefined) }),
  component: AgentsPage,
})
