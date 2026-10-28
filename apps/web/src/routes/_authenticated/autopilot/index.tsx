import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Autopilot } from '@/features/autopilot'

export const Route = createFileRoute('/_authenticated/autopilot/')({
  validateSearch: z.object({
    tab: z.enum(['routines', 'templates', 'goals']).optional(),
    routine: z.string().optional(),
    goal: z.string().optional(),
  }),
  component: Autopilot,
})
