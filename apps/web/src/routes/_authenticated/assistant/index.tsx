import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

// /assistant opens a new chat on the assistant's page; `?draft=` puts a question in its message box (a brief's link).
export const Route = createFileRoute('/_authenticated/assistant/')({
  validateSearch: z.object({ draft: z.string().max(500).optional().catch(undefined) }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/assistant/$chatId',
      params: { chatId: crypto.randomUUID() },
      search: search.draft ? { draft: search.draft } : {},
      replace: true,
    })
  },
})
