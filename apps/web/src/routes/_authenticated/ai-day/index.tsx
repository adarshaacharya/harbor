import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

// Today and AI's day became Home.
export const Route = createFileRoute('/_authenticated/ai-day/')({
  validateSearch: z.object({
    days: z
      .union([z.literal(0), z.literal(1), z.literal(30)])
      .optional()
      .catch(undefined),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/home', search, replace: true })
  },
})
