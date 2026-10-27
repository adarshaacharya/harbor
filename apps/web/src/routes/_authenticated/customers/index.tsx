import { CONTACT_SEGMENTS, CONTACT_SORTS } from '@omni/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Customers } from '@/features/customers'

export const Route = createFileRoute('/_authenticated/customers/')({
  validateSearch: z.object({
    segment: z.enum(CONTACT_SEGMENTS).catch('all'),
    sort: z.enum(CONTACT_SORTS).optional().catch(undefined),
    label: z.string().max(60).optional().catch(undefined),
    q: z.string().max(100).optional().catch(undefined),
    page: z.number().int().min(1).optional().catch(undefined),
    /** The customer open in the side panel. */
    customer: z.uuid().optional().catch(undefined),
  }),
  component: Customers,
})
