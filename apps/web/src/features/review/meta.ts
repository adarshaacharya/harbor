/** Review's tabs: how the AI's chats went, its tests, how it finds products, and what it did on its own. */
export const REVIEW_TABS = ['chats', 'tests', 'search', 'results'] as const
export type ReviewTab = (typeof REVIEW_TABS)[number]
