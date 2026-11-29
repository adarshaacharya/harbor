import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AgentsPage } from '@/features/agents'
import { AGENTS_PAGE_TABS } from '@/features/agents/meta'

export const Route = createFileRoute('/_authenticated/agents/')({
  validateSearch: z.object({
    tab: z.enum(AGENTS_PAGE_TABS).optional().catch(undefined),
    /** A skill to open for editing in the library (from an agent's page). */
    skill: z.string().optional().catch(undefined),
  }),
  component: AgentsPage,
})
