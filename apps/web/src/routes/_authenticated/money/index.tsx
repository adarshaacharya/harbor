import { pageFilters } from '@harbor/shared/pages'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Money } from '@/features/money'

export const Route = createFileRoute('/_authenticated/money/')({
  validateSearch: z.object({
    period: pageFilters.money.shape.period.catch('this-month'),
    // Fees, refunds and expenses were tabs of their own; old links to them open Costs.
    tab: z
      .preprocess((t) => (t === 'out' || t === 'expenses' ? 'costs' : t), pageFilters.money.shape.tab)
      .catch('collect'),
  }),
  component: Money,
})
