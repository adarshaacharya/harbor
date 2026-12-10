import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Broadcasts } from '@/features/broadcasts'

export const Route = createFileRoute('/_authenticated/broadcasts/')({
  validateSearch: z.object({
    /** The WhatsApp templates broadcasts send, instead of the broadcasts. */
    tab: z.literal('templates').optional().catch(undefined),
  }),
  component: Broadcasts,
})
