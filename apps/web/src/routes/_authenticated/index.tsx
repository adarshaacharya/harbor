import { createFileRoute, redirect } from '@tanstack/react-router'
import { shopsQuery } from '@/lib/api'

// Owners and admins start on Today (what needs them); agents work the inbox.
export const Route = createFileRoute('/_authenticated/')({
  beforeLoad: async ({ context }) => {
    const { shops, current } = await context.queryClient.ensureQueryData(shopsQuery)
    throw redirect({ to: shops.find((s) => s.id === current)?.role === 'agent' ? '/inbox' : '/today' })
  },
})
