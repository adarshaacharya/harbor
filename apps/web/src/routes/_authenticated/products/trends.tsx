import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Trends } from '@/features/trends'

export const Route = createFileRoute('/_authenticated/products/trends')({
  validateSearch: z.object({
    /** The report open on the right. */
    report: z.uuid().optional().catch(undefined),
  }),
  component: Trends,
})
