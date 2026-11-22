import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Targets } from '@/features/targets'

export const Route = createFileRoute('/_authenticated/targets/')({
  validateSearch: z.object({ id: z.uuid().optional().catch(undefined) }),
  component: function TargetsRoute() {
    const { id } = Route.useSearch()
    return <Targets selected={id} />
  },
})
