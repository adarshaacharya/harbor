import { CONTACT_SEGMENTS } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Customers } from '@/features/customers'

export const Route = createFileRoute('/_authenticated/customers/')({
  // Loose: the table keeps its own page, sort and filters in the URL too.
  validateSearch: z.looseObject({
    segment: z.enum(CONTACT_SEGMENTS).catch('all'),
    /** The customer open in the side panel. */
    customer: z.uuid().optional().catch(undefined),
  }),
  component: Customers,
})
