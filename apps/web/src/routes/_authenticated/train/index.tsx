import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { TRAIN_TABS, Train } from '@/features/train'

export const Route = createFileRoute('/_authenticated/train/')({
  validateSearch: z.object({ tab: z.enum(TRAIN_TABS).optional() }),
  component: Train,
})
