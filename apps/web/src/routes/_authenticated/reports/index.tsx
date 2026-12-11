import { REPORT_RANGES } from '@harbor/shared'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { Reports } from '@/features/reports'

export const Route = createFileRoute('/_authenticated/reports/')({
  validateSearch: z.object({
    days: z
      .union(REPORT_RANGES.map((d) => z.literal(d)) as [z.ZodLiteral<7>, z.ZodLiteral<30>, z.ZodLiteral<90>])
      .optional()
      .catch(undefined),
    /** Targets or the owner's saved reports instead of the overview; `ai` is from before AI results moved to Review. */
    view: z.enum(['targets', 'saved', 'ai']).optional().catch(undefined),
    /** The target open in Targets. */
    target: z.uuid().optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.view === 'ai') throw redirect({ to: '/review', search: { tab: 'results' }, replace: true })
  },
  component: Reports,
})
