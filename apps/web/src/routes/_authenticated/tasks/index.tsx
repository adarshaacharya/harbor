import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { TasksPage } from '@/features/tasks'

export const Route = createFileRoute('/_authenticated/tasks/')({
  validateSearch: z.object({
    /** The open task (`job:…` or `run:…`). */
    task: z.string().optional().catch(undefined),
    /** Only one agent's tasks. */
    agent: z.string().optional().catch(undefined),
  }),
  component: TasksPage,
})
