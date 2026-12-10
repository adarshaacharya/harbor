import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

// Targets are a Reports view now; running ones show on Home.
export const Route = createFileRoute('/_authenticated/targets/')({
  validateSearch: z.object({ id: z.uuid().optional().catch(undefined) }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/reports', search: { view: 'targets', target: search.id }, replace: true })
  },
})
