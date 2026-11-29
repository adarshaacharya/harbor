import { createFileRoute } from '@tanstack/react-router'
import { RulesPage } from '@/features/agents/rules'

// "Bring your rules": a shop's own policy becomes an agent, each part linked to the line it came from.
export const Route = createFileRoute('/_authenticated/agents/new_/rules')({
  component: RulesPage,
})
