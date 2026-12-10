import { createFileRoute, redirect } from '@tanstack/react-router'

// The Inspector is Review›Chats now.
export const Route = createFileRoute('/_authenticated/inspector/')({
  beforeLoad: () => {
    throw redirect({ to: '/review', replace: true })
  },
})
