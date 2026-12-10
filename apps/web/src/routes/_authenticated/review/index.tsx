import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ReviewPage } from '@/features/review'
import { REVIEW_TABS } from '@/features/review/meta'

export const Route = createFileRoute('/_authenticated/review/')({
  validateSearch: z.object({
    tab: z.enum(REVIEW_TABS).optional().catch(undefined),
    /** The Chats tab's period. */
    days: z.literal(30).optional().catch(undefined),
  }),
  component: ReviewPage,
})
