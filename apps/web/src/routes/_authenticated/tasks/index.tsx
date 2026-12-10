import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { routineRunQuery, tasksQuery } from '@/lib/api'

/**
 * There's no Tasks page any more: each job lives in the chat that started it, each routine run in its routine. Old
 * links (bell, email, Telegram, bookmarks) still land: a job opens its chat, a run its own page, the rest the
 * assistant.
 */
export const Route = createFileRoute('/_authenticated/tasks/')({
  validateSearch: z.object({
    /** The task an old link opened (`job:…` or `run:…`). */
    task: z.string().optional().catch(undefined),
  }),
  beforeLoad: async ({ search, context }) => {
    const [kind, id] = search.task?.split(':') ?? []
    if (kind === 'run' && id) {
      const found = await context.queryClient.fetchQuery(routineRunQuery(id)).catch(() => null)
      if (found)
        throw redirect({
          to: '/routines/$routineId/runs/$runId',
          params: { routineId: found.routineId, runId: id },
          replace: true,
        })
    }
    if (kind === 'job' && id) {
      const tasks = await context.queryClient.fetchQuery(tasksQuery).catch(() => [])
      const chatId = tasks.find((t) => t.jobId === id)?.chatId
      if (chatId) throw redirect({ to: '/assistant/$chatId', params: { chatId }, replace: true })
    }
    throw redirect({ to: '/assistant', replace: true })
  },
})
