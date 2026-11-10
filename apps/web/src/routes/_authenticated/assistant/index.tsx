import { createFileRoute, redirect } from '@tanstack/react-router'

// /assistant opens a new chat on the assistant's page.
export const Route = createFileRoute('/_authenticated/assistant/')({
  beforeLoad: () => {
    throw redirect({ to: '/assistant/$chatId', params: { chatId: crypto.randomUUID() }, replace: true })
  },
})
