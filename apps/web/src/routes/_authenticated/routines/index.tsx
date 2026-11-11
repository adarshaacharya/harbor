import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { RoutinesPage } from '@/features/routines/routines-page'

export const Route = createFileRoute('/_authenticated/routines/')({
  validateSearch: z.object({
    /** `updates` is from before routine runs moved to Tasks. */
    tab: z.enum(['updates', 'routines', 'templates']).optional(),
    /** Older links opened an automation in a side panel; it has its own page now. */
    routine: z.string().optional(),
    goal: z.string().optional(),
  }),
  beforeLoad: ({ search }) => {
    if (search.routine) throw redirect({ to: '/routines/$routineId', params: { routineId: search.routine } })
    if (search.tab === 'updates') throw redirect({ to: '/tasks' })
  },
  component: RoutinesPage,
})
