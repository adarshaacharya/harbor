import { createFileRoute } from '@tanstack/react-router'
import { Broadcasts } from '@/features/broadcasts'

export const Route = createFileRoute('/_authenticated/broadcasts/')({
  component: Broadcasts,
})
