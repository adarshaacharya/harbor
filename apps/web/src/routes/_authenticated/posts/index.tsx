import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Posts } from '@/features/posts'

export const Route = createFileRoute('/_authenticated/posts/')({
  validateSearch: z.object({
    view: z.enum(['calendar']).optional().catch(undefined),
    /** A post open in the composer, or "new". */
    post: z.string().optional().catch(undefined),
  }),
  component: Posts,
})
