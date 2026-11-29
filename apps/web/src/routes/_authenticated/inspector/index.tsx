import { createFileRoute } from '@tanstack/react-router'
import { InspectorPage } from '@/features/inspector'

// Every AI chat checked: what went wrong and why, by agent and skill, and fixing it.
export const Route = createFileRoute('/_authenticated/inspector/')({
  component: InspectorPage,
})
