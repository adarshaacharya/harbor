import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { AgentsPage } from '@/features/agents'
import { AGENTS_PAGE_TABS, OLD_AGENTS_TABS } from '@/features/agents/meta'

export const Route = createFileRoute('/_authenticated/agents/')({
  validateSearch: z.object({
    tab: z
      .enum([...AGENTS_PAGE_TABS, ...OLD_AGENTS_TABS])
      .optional()
      .catch(undefined),
    /** Agents or skills: the shop's own, or the library's to add. */
    view: z.enum(['browse']).optional().catch(undefined),
    /** A skill to open for editing in the library (from an agent's page). */
    skill: z.string().optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.tab === 'test') throw redirect({ to: '/review', search: { tab: 'tests' }, replace: true })
    if (search.tab === 'discovery') throw redirect({ to: '/review', search: { tab: 'search' }, replace: true })
    if (search.tab === 'library') throw redirect({ to: '/agents', search: { view: 'browse' }, replace: true })
  },
  component: AgentsPage,
})
