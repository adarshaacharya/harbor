import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { HomePage, preloadHome } from '@/features/home'

export const Route = createFileRoute('/_authenticated/home/')({
  validateSearch: z.object({
    days: z
      .union([z.literal(0), z.literal(1), z.literal(30)])
      .optional()
      .catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ days: search.days }),
  loader: ({ context, deps }) => preloadHome(context.queryClient, deps.days),
  component: HomePage,
})
