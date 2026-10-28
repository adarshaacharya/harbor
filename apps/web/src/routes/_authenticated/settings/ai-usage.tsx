import { createFileRoute, redirect } from '@tanstack/react-router'

/** AI usage moved into the AI model page's Usage tab; old links land there. */
export const Route = createFileRoute('/_authenticated/settings/ai-usage')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/ai-model', search: { tab: 'usage' }, replace: true })
  },
})
