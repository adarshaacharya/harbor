import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Autopilot } from '@/features/goals'

export const Route = createFileRoute('/_authenticated/autopilot/')({
  validateSearch: z.object({ goal: z.string().optional() }),
  component: Autopilot,
})
