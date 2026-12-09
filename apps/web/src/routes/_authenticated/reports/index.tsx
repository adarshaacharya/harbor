import { REPORT_RANGES } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Reports } from '@/features/reports'

export const Route = createFileRoute('/_authenticated/reports/')({
  validateSearch: z.object({
    days: z
      .union(REPORT_RANGES.map((d) => z.literal(d)) as [z.ZodLiteral<7>, z.ZodLiteral<30>, z.ZodLiteral<90>])
      .optional()
      .catch(undefined),
    /** AI results instead of the overview. */
    view: z.literal('ai').optional().catch(undefined),
  }),
  component: Reports,
})
