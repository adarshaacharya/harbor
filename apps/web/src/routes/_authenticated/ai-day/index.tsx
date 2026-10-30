import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { AiDayPage } from '@/features/ai-day'

export const Route = createFileRoute('/_authenticated/ai-day/')({
  validateSearch: z.object({
    days: z
      .union([z.literal(7), z.literal(30)])
      .optional()
      .catch(undefined),
  }),
  component: AiDayPage,
})
