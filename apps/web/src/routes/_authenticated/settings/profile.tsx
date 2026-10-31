import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { SettingsProfile } from '@/features/settings/profile'

export const Route = createFileRoute('/_authenticated/settings/profile')({
  validateSearch: z.object({ tab: z.enum(['security']).optional().catch(undefined) }),
  component: SettingsProfile,
})
