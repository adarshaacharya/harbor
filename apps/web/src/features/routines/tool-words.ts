/**
 * What the tools a routine's agent uses are called for the owner. A runbook names tools by id (`remind-teammate`),
 * since the agent reads it; the owner reads these instead. Ids that are plain words (team, report) stay as they are.
 */
export const TOOL_WORDS: Record<string, string> = {
  // Looking things up.
  'query-shop-data': 'Shop data',
  'shop-stats': 'Sales and chats',
  'stock-levels': 'Stock levels',
  'find-orders': 'Find orders',
  'find-chats': 'Find chats',
  'check-orders': 'The customer’s orders',
  'check-listings': 'Check listings',
  'search-products': 'Search products',
  'who-to-message': 'Who to message',
  'customer-insights': 'Customer insights',
  // The team and chats.
  'waiting-chats': 'Waiting chats',
  'orders-awaiting-approval': 'Orders awaiting approval',
  'stock-running-out': 'Stock running out',
  'goals-overview': 'Follow-ups so far',
  'remind-teammate': 'Remind a teammate',
  'assign-waiting-chat': 'Assign a waiting chat',
  'add-team-note': 'Team note',
  // Customers.
  'start-follow-up-goal': 'Start a follow-up',
  'find-askers': 'Who asked',
  'find-customers': 'Find customers',
  'send-payment-link': 'Payment link',
  'pay-by': 'Note the day they pay',
  // Learning from chats.
  'answered-questions': 'Questions the team answered',
  'teammate-takeovers': 'Chats the team took over',
  'customer-themes': 'What customers ask about',
  'unanswered-questions': 'Unanswered questions',
  'orders-after-long-chats': 'Orders after long chats',
  'lost-sales': 'Shoppers who didn’t buy',
  'returns-after-chats': 'Returns after chats',
  'owner-edits': 'Edits to the AI’s drafts',
  'stopped-replies': 'Stopped replies',
  'low-scored-chats': 'Low-scored chats',
  'rules-in-full': 'The shop’s skills and knowledge',
  'approved-lately': 'Recently approved',
  'ai-answered': 'Chats the AI answered',
  'report-outcome': 'Note if it helped',
  'ai-skill-use': 'Skills used',
  'run-test-chats': 'Run the tests',
  'already-known': 'What it already knows',
  // Files, posts, suppliers and the market.
  'copy-to-sandbox': 'Copy shop data',
  'share-sandbox-file': 'Share a file',
  'read-photo': 'Read a photo',
  'recent-posts': 'Recent posts',
  'draft-post': 'Draft a post',
  'save-post-idea': 'Save a post idea',
  'save-post-photos': 'Save post photos',
  'draft-purchase-order': 'Draft a supplier order',
  'read-competitor': 'Read a competitor',
  'suggest-price': 'Suggest a price',
  'research-market': 'Research the market',
  'recent-market-reports': 'Recent market reports',
  'read-market-report': 'Read a market report',
}

// Longest first, so `find-orders` never eats part of a longer id; not inside a file name, address or longer word.
const IDS = new RegExp(
  `(?<![\\w./-])(${Object.keys(TOOL_WORDS)
    .sort((a, b) => b.length - a.length)
    .join('|')})(?![\\w-]|\\.\\w)`,
  'g',
)

/** A runbook as the owner reads it: each tool id becomes its name, in bold. */
export const inOwnerWords = (text: string) => text.replace(IDS, (id) => `**${TOOL_WORDS[id]}**`)
