import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

/**
 * What the owner's Assistant can make or change, by area of the app, with the tools that do it: one list, so "what
 * can you do?" is answered from the tools it really has (VCOS's describe_app, from its page list). A test checks that
 * every tool named here is one of the Assistant's and every change tool is named here, so it stays true as tools are
 * added. `cant` says what stays on its page, so the answer points there instead of promising.
 */
export type Ability = {
  area: string
  /** The page it lives on, as an app path. */
  page: string
  can: string
  cant?: string
  /** The Assistant's tools for it, by their names in its tool set. */
  tools: string[]
}

export const ABILITIES: Ability[] = [
  {
    area: 'Agents',
    page: '/agents',
    can: 'Make an agent (one that talks to customers starts as a draft, or a specialist for your team), change its name, job, steps, when it steps in, what it may use, never rules and skills; add a Prebuilt one.',
    cant: 'Put a customer agent live (after its tests, on its page), its model or monthly limit, or remove it.',
    tools: ['findSimilar', 'createAgent', 'changeAgent', 'addPrebuilt'],
  },
  {
    area: 'Skills',
    page: '/agents?tab=skills',
    can: 'Add a skill, change its words, who follows it, on or off and end day, go back to an earlier version, remove it; add a Prebuilt one.',
    cant: 'Its tests, checks and the knowledge it reads (on its page).',
    tools: ['findSimilar', 'addSkill', 'updateSkill', 'skillVersions', 'restoreSkill', 'removeSkill', 'addPrebuilt'],
  },
  {
    area: 'Artifacts',
    page: '/agents?tab=artifacts',
    can: 'Draft one from a skill or a line of words.',
    cant: 'Approve it or turn it on (on its page, after you check the taps).',
    tools: ['findSimilar', 'createArtifact'],
  },
  {
    area: 'Knowledge',
    page: '/agents?tab=knowledge',
    can: 'Add what the AI should know (a policy, sizes, store hours) and change or turn off an entry.',
    cant: 'Add a web page or a file (on the Knowledge tab).',
    tools: ['findSimilar', 'addKnowledge', 'updateKnowledge'],
  },
  {
    area: 'Routines',
    page: '/routines',
    can: 'Add a routine (a report for you, or messages to customers after an event), switch it on or off, change when it runs or what it does.',
    tools: ['listRoutines', 'createRoutine', 'changeRoutine', 'addPrebuilt'],
  },
  {
    area: 'Products and stock',
    page: '/products',
    can: 'Look up stock, change stock and prices (one, or many from a sheet), add products from photos or a price list, fix product details.',
    tools: [
      'stockLevels',
      'updateStock',
      'updatePrice',
      'checkChanges',
      'applyChanges',
      'draftProduct',
      'createProduct',
      'checkProductsFile',
      'addProducts',
      'checkListings',
      'updateProductDetails',
    ],
  },
  {
    area: 'Orders and delivery',
    page: '/orders',
    can: 'Find orders, confirm, cancel or mark them sent, delivered, returned or paid, add tracking and tags, set the day they’ll be paid by, receive returns, compare couriers and book a delivery.',
    tools: [
      'findOrders',
      'orderAction',
      'setTracking',
      'setOrderTags',
      'setPayBy',
      'returnReceived',
      'findDeliveryArea',
      'compareCouriers',
      'bookDelivery',
    ],
  },
  {
    area: 'Customers and chats',
    page: '/inbox',
    can: 'Find chats and customers, see who to message and why, and message a customer.',
    tools: ['findChats', 'findCustomers', 'customerInsightsTool', 'whoToMessage', 'messageCustomer'],
  },
  {
    area: 'Money',
    page: '/money',
    can: 'Check a courier payout statement and apply it, and record an expense. Money always gets its own card.',
    tools: ['checkPayout', 'applyPayout', 'recordExpense'],
  },
  {
    area: 'Posts and pages',
    page: '/posts',
    can: 'Write and schedule posts, save photos and ideas, pick a giveaway winner, make sale pages and change the shop page.',
    tools: [
      'recentPosts',
      'savePostPhotos',
      'savePostIdea',
      'schedulePost',
      'pickGiveawayWinner',
      'listSalePages',
      'saveSalePage',
      'updateShopPage',
    ],
  },
  {
    area: 'Reports and files',
    page: '/reports',
    can: 'Answer questions from your shop’s data, make charts, spreadsheets and PDFs, save them as reports to run again, and run long jobs in the background.',
    tools: [
      'shopStats',
      'queryShopData',
      'copyToSandbox',
      'shareSandboxFile',
      'readPhoto',
      'saveReport',
      'scheduleReport',
      'deleteReport',
    ],
  },
  {
    area: 'Settings',
    page: '/settings',
    can: 'Turn AI replies on or off, see what is usual in your country, and undo recent changes.',
    cant: 'Channels, payments, connectors, team and keys (on their Settings pages).',
    tools: ['setAi', 'setupForCountry', 'findConnections', 'recentChanges', 'undoChanges'],
  },
]

export const describeAbilities = createTool({
  id: 'describe-abilities',
  description:
    'What you can make or change for the owner, by area, and what stays on its page. Use it to answer "what can you ' +
    'do?" or before saying something can’t be done.',
  inputSchema: z.object({}),
  execute: async () => ({
    areas: ABILITIES.map(({ area, page, can, cant }) => ({ area, page, can, ...(cant ? { onItsPage: cant } : {}) })),
    note: 'Every change shows the owner a card to approve first. Answer in a few short lines, with page links.',
  }),
})
