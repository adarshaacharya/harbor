import { MONEY_PERIODS } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Money } from '@/features/money'

export const Route = createFileRoute('/_authenticated/money/')({
  validateSearch: z.object({
    period: z.enum(MONEY_PERIODS).catch('this-month'),
    tab: z.enum(['collect', 'owe', 'received', 'out', 'expenses']).catch('collect'),
  }),
  component: Money,
})
