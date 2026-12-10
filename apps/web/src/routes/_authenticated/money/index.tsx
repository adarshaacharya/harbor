import { MONEY_PERIODS } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Money } from '@/features/money'

export const Route = createFileRoute('/_authenticated/money/')({
  validateSearch: z.object({
    period: z.enum(MONEY_PERIODS).catch('this-month'),
    // Fees, refunds and expenses were tabs of their own; old links to them open Costs.
    tab: z
      .preprocess(
        (t) => (t === 'out' || t === 'expenses' ? 'costs' : t),
        z.enum(['collect', 'owe', 'received', 'costs']),
      )
      .catch('collect'),
  }),
  component: Money,
})
