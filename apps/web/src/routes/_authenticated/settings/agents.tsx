import { createFileRoute, redirect } from '@tanstack/react-router'

// "Agents" now means the shop's own AI; Claude & ChatGPT moved here.
export const Route = createFileRoute('/_authenticated/settings/agents')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/ai-apps' })
  },
})
