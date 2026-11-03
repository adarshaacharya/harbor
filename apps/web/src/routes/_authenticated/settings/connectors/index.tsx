import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { SettingsConnectors } from '@/features/settings/connectors'

export const Route = createFileRoute('/_authenticated/settings/connectors/')({
  // An app to set up, from the Operations agent's link ("Connect AfterShip").
  validateSearch: z.object({ app: z.string().max(40).optional() }),
  component: SettingsConnectors,
})
