import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { ReviewPage } from '@/features/review'
import { OLD_REVIEW_TABS, REVIEW_TABS } from '@/features/review/meta'

const OLD = Object.keys(OLD_REVIEW_TABS) as (keyof typeof OLD_REVIEW_TABS)[]

export const Route = createFileRoute('/_authenticated/review/')({
  validateSearch: z.object({
    tab: z
      .enum([...REVIEW_TABS, ...OLD])
      .optional()
      .catch(undefined),
    /** The Results tab's period. */
    days: z.literal(30).optional().catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    if (search.tab === 'chats' || search.tab === 'search') {
      const tab = OLD_REVIEW_TABS[search.tab]
      throw redirect({ to: '/review', search: tab === 'fix' ? {} : { ...search, tab }, replace: true })
    }
  },
  component: ReviewPage,
})
