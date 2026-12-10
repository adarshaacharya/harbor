/** Review's tabs: what to fix, the tests, and how the AI is doing. */
export const REVIEW_TABS = ['fix', 'tests', 'results'] as const
export type ReviewTab = (typeof REVIEW_TABS)[number]

/** Tabs from before the page had three, and where each one's content lives now. */
export const OLD_REVIEW_TABS = { chats: 'fix', search: 'results' } as const satisfies Record<string, ReviewTab>
