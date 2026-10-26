import { ORDER_STATUSES } from '@omni/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Orders } from '@/features/orders'

export const Route = createFileRoute('/_authenticated/orders/')({
  // Pending first: approving AI orders is the main job of this page.
  validateSearch: z.object({
    status: z.enum([...ORDER_STATUSES, 'all']).catch('pending'),
    // The open order, by number, so a link can open it directly.
    order: z.number().int().positive().optional().catch(undefined),
  }),
  component: Orders,
})
