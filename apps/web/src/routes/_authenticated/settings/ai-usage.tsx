import { USAGE_RANGES } from '@omni/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { SettingsAiUsage } from '@/features/settings/ai-usage'

export const Route = createFileRoute('/_authenticated/settings/ai-usage')({
  validateSearch: z.object({ range: z.enum(USAGE_RANGES).optional().catch(undefined) }),
  component: SettingsAiUsage,
})
