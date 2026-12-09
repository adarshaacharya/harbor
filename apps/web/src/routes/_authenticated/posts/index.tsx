import { INSIGHTS_RANGES } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Posts } from '@/features/posts'
import { POST_FILTERS, POST_TABS } from '@/features/posts/parts'

export const Route = createFileRoute('/_authenticated/posts/')({
  validateSearch: z.object({
    tab: z.enum(POST_TABS).optional().catch(undefined),
    /** The calendar's view: a week of hours (the default) or a month. */
    view: z.enum(['week', 'month']).optional().catch(undefined),
    /** The calendar's week or month, as a day in it (YYYY-MM-DD); today when absent. */
    date: z.string().optional().catch(undefined),
    filter: z.enum(POST_FILTERS).optional().catch(undefined),
    range: z.enum(INSIGHTS_RANGES).optional().catch(undefined),
    /** A post open in the composer, or "new". */
    post: z.string().optional().catch(undefined),
  }),
  component: Posts,
})
