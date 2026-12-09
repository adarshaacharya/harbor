import { CHANNELS } from '@harbor/shared'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { InboxLayout } from '@/features/inbox/inbox-layout'

// Filters live in the URL, so a view can be bookmarked and survives reloads.
// All optional so plain links to /inbox stay valid; the inbox applies the defaults (All, Active).
const inboxSearch = z.object({
  view: z.enum(['mine', 'unassigned', 'all']).optional().catch(undefined),
  status: z.enum(['active', 'snoozed', 'resolved', 'all']).optional().catch(undefined),
  channel: z.enum(CHANNELS).optional().catch(undefined),
  label: z.string().max(60).optional().catch(undefined),
  handler: z.enum(['ai', 'human']).optional().catch(undefined),
  review: z.enum(['needs-look']).optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
})

export type InboxSearch = z.infer<typeof inboxSearch>

export const Route = createFileRoute('/_authenticated/inbox')({
  validateSearch: inboxSearch,
  component: InboxLayout,
})
