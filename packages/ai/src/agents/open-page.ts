import { PAGE_KEYS, PAGES, type PageFilters, pageFilters, pageLink } from '@harbor/shared/pages'
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

const filtered = Object.keys(pageFilters) as (keyof PageFilters)[]

/**
 * Opens a page of the app with its filters ("show me unpaid orders from last week"): the link is built from the
 * pages' own filter list in @harbor/shared, the one their routes read, so it always lands on a working view. It only
 * makes a link; the app shows it as a card with Open.
 */
export const openPage = createTool({
  id: 'open-page',
  description:
    'Open a page of the app for the owner, filtered to what they asked to see, e.g. unpaid orders placed last week. ' +
    'Use it when they want to see or check something on a page; to answer a question, look it up instead.',
  inputSchema: z.object({
    page: z.enum(PAGE_KEYS),
    title: z
      .string()
      .min(1)
      .max(60)
      .describe('What it shows, in the owner’s words, e.g. "Unpaid orders from last week"'),
    orders: pageFilters.orders.partial().optional().describe('Only with page "orders"'),
    customers: pageFilters.customers.partial().optional().describe('Only with page "customers"'),
    inbox: pageFilters.inbox.partial().optional().describe('Only with page "inbox"'),
    money: pageFilters.money.partial().optional().describe('Only with page "money"'),
  }),
  mcp: { annotations: { readOnlyHint: true } },
  execute: async (input) => {
    const { page, title } = input
    const wrong = filtered.find((key) => key !== page && input[key])
    if (wrong)
      return { ok: false as const, error: `Those filters are for ${PAGES[wrong].title}, not ${PAGES[page].title}` }
    const filters = (filtered.includes(page as keyof PageFilters) ? input[page as keyof PageFilters] : undefined) ?? {}
    return {
      ok: true as const,
      opened: { title, page: PAGES[page].title, link: pageLink(page, filters) },
      note: 'The app shows it as a card with Open; don’t repeat the link.',
    }
  },
})
