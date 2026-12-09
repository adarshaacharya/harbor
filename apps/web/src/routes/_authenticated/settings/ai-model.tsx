import { USAGE_RANGES } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { SettingsAiModel } from '@/features/settings/ai-model'

export const Route = createFileRoute('/_authenticated/settings/ai-model')({
  validateSearch: z.object({
    tab: z.enum(['usage']).optional().catch(undefined),
    range: z.enum(USAGE_RANGES).optional().catch(undefined),
  }),
  component: SettingsAiModel,
})
