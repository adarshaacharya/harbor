import { pageFilters } from '@harbor/shared/pages'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { InboxLayout, preloadInbox } from '@/features/inbox/inbox-layout'

// Filters live in the URL, so a view can be bookmarked and survives reloads.
// All optional so plain links to /inbox stay valid; the inbox applies the defaults (All, Active).
const f = pageFilters.inbox.shape
const inboxSearch = z.object({
  view: f.view.optional().catch(undefined),
  status: f.status.optional().catch(undefined),
  channel: f.channel.optional().catch(undefined),
  label: f.label.optional().catch(undefined),
  handler: f.handler.optional().catch(undefined),
  review: f.review.optional().catch(undefined),
  q: f.q.optional().catch(undefined),
})

export type InboxSearch = z.infer<typeof inboxSearch>

export const Route = createFileRoute('/_authenticated/inbox')({
  validateSearch: inboxSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => preloadInbox(context.queryClient, deps),
  component: InboxLayout,
})
