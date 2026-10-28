import type { RoutineTemplate } from '@omni/shared'

/**
 * The routine gallery. Each entry is plain data: adding one copies it into the shop as an ordinary routine the
 * owner can edit, switch off or delete. `installed` ones are added (and on) in every new shop.
 */
export const ROUTINE_TEMPLATES: RoutineTemplate[] = [
  {
    key: 'morning-check',
    name: 'Morning check',
    description: 'Looks over waiting chats, orders, stock and goals, nudges the team, and reports what needs you.',
    trigger: { type: 'daily', time: '07:30' },
    toolsets: ['team'],
    notify: 'needed',
    channels: ['inbox'],
    installed: true,
    instructions: [
      'Look over the shop so nothing falls through the cracks. Customers are served by the sales AI and the team.',
      'Check waiting-chats, orders-awaiting-approval, stock-running-out, goals-overview and team.',
      'Then act, sparingly:',
      '- A chat waiting over 2 hours: if unassigned, assign-waiting-chat; if assigned (or the AI handed it over), remind-teammate the assignee once.',
      '- Orders awaiting approval over 2 hours: one remind-teammate to an owner or admin, with the oldest order number and all the numbers in the note.',
      'Report in at most 8 bullet lines: what you found, what you did, and what needs the owner (reorders, stuck goals). Needs attention: anything the owner should do today.',
    ].join('\n'),
  },
  {
    key: 'daily-summary',
    name: 'Daily summary',
    description: 'Yesterday in numbers, and what needs someone today.',
    trigger: { type: 'daily', time: '08:00' },
    toolsets: ['shop', 'team'],
    notify: 'always',
    channels: ['telegram'],
    installed: true,
    instructions: [
      'Write the owner a short morning summary of the last 24 hours.',
      'Use shop-stats with days 1 for chats, how many the AI handled alone, orders and sales; goals-overview for goals reached and stuck; orders-awaiting-approval, waiting-chats and stock-running-out for what needs someone.',
      'Format: one line each for chats, orders and sales, and AI goals; then "Needs you" with a bullet per item (orders awaiting approval, chats waiting, goals that need a teammate, low stock). If nothing needs anyone, say so in one line.',
    ].join('\n'),
  },
  {
    key: 'learning',
    name: 'Learn from today’s chats',
    description: 'Studies the day’s chats and suggests skills and knowledge for you to approve.',
    trigger: { type: 'daily', time: '21:30' },
    toolsets: ['learning'],
    notify: 'needed',
    channels: ['inbox'],
    installed: true,
    instructions: [
      'Help the shop’s AI get better from experience: study the recent chats, then suggest what it should learn. The owner approves every suggestion.',
      'Look at answered-questions, teammate-takeovers, unanswered-questions and orders-after-long-chats. Check already-known first so you never suggest what exists.',
      'Suggest with care (at most 5, only clear wins):',
      '- knowledge: a fact a teammate gave that will come up again (bulk prices, delivery areas and charges, policies), written as a short general fact, not about one customer.',
      '- skill: a procedure that worked or that teammates keep doing (e.g. a wholesale enquiry). trigger = when it applies; content = numbered steps for the AI using its tools (search-products, ask-owner, place-order, send-payment-link…).',
      '- gap: the same kind of question asked by 2+ customers that the AI could not answer and nobody added to knowledge. content = the question; count = how many.',
      'Never include customers’ personal details or anything already known or waiting for review.',
      'Report in one or two sentences: what you looked at and what you suggested. Needs attention: you suggested something to review.',
    ].join('\n'),
  },
  {
    key: 'slow-sellers',
    name: 'Slow sellers',
    description: 'Products that barely sold this week, with an idea to move each one.',
    trigger: { type: 'weekly', time: '18:00', days: [5] },
    toolsets: ['shop'],
    notify: 'always',
    channels: ['inbox'],
    installed: false,
    instructions:
      'Find products in stock that sold little or nothing in the last 7 days (stock-levels, shop-stats with days 7 for the best sellers to compare). List up to 5 with their stock, and suggest one idea each: a bundle, a small discount, or a post. Keep it short.',
  },
  {
    key: 'unpaid-orders',
    name: 'Unpaid orders',
    description: 'Orders still unpaid after two days, so you can follow up.',
    trigger: { type: 'daily', time: '09:00' },
    toolsets: ['shop'],
    notify: 'needed',
    channels: ['inbox'],
    installed: false,
    instructions:
      'Find orders that are not cancelled and still unpaid two or more days after they were placed (find-orders). List each with the order link, customer, amount and age. Needs attention: any such order.',
  },
  {
    key: 'cancelled-order-alert',
    name: 'Cancelled order alert',
    description: 'Why an order was cancelled, and what you could do about it.',
    trigger: { type: 'event', event: 'order.cancelled' },
    toolsets: ['shop'],
    notify: 'always',
    channels: ['inbox'],
    installed: false,
    instructions:
      'An order was just cancelled. Look at the order and the customer’s recent chat (find-orders, find-chats) to find the likely reason. Tell the owner in two or three lines: what was cancelled, the likely reason, and one thing they could do (for example offer an alternative).',
  },
  {
    key: 'waiting-chat-alert',
    name: 'Chat waiting too long',
    description: 'Assigns or reminds a teammate when a customer waits over an hour.',
    trigger: { type: 'event', event: 'chat.waiting' },
    toolsets: ['team'],
    notify: 'needed',
    channels: ['inbox'],
    installed: false,
    instructions:
      'A customer has waited over an hour for a reply. If the chat is unassigned, assign-waiting-chat; if it is assigned, remind-teammate the assignee once. Needs attention only when nobody could take it.',
  },
  {
    key: 'weekly-report',
    name: 'Weekly sales report',
    description: 'Last week’s chats, orders, sales and best sellers, compared with the week before.',
    trigger: { type: 'weekly', time: '09:00', days: [1] },
    toolsets: ['shop'],
    notify: 'always',
    channels: ['inbox', 'telegram'],
    installed: false,
    instructions:
      'Summarise the last 7 days with shop-stats (days 7) and compare with the 7 days before (days 14, minus this week). Report chats, orders, sales, the best sellers, and one thing that went well or needs attention.',
  },
]

export const findTemplate = (key: string) => ROUTINE_TEMPLATES.find((t) => t.key === key)
