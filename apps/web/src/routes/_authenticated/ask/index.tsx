import { createFileRoute, redirect } from '@tanstack/react-router'

// /ask opens a new chat on the assistant's page.
export const Route = createFileRoute('/_authenticated/ask/')({
  beforeLoad: () => {
    throw redirect({ to: '/ask/$chatId', params: { chatId: crypto.randomUUID() }, replace: true })
  },
})
