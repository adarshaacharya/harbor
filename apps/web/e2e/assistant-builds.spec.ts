import { expect, type Page, test } from '@playwright/test'

/**
 * The Assistant makes things on the Agents page by chatting: before saving a new agent it shows the whole agent on
 * its card (who it talks to, when it steps in, what it may use, its skills and steps) with Approve and Decline, and
 * after saving, each thing it made (here an agent, and a skill from a plan) shows with Open to its page. Chats are
 * mocked, so nothing is saved and no AI is called.
 */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const proposing = uuid(0xe2eb01)
const saved = uuid(0xe2eb02)
const minutes = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

const asked = (text: string) => ({ id: `u-${text.length}`, role: 'user', parts: [{ type: 'text', text }] })

/** The card create-agent shows before anything is saved (its check, as the server sends it). */
const agentCard = {
  title: 'Make the agent “Wholesale helper”?',
  rows: [
    { name: 'Talks to', to: 'Customers' },
    { name: 'Job', to: 'Answers wholesale and bulk order questions' },
    { name: 'Steps in for', to: 'Wholesale prices, bulk orders and reseller enquiries' },
    { name: 'May use', to: 'Products, Order lookup' },
    { name: 'Skills', to: 'Bulk pricing' },
    { name: 'Never', to: 'Promise a discount the owner hasn’t set' },
  ],
  notes: [
    '1. Ask what they want and how many',
    '2. Share the price list for that quantity',
    '3. Hand big orders to the team',
    'Starts as a draft: it takes no chats until you try it and put it live.',
  ],
}

const chatsFor = {
  [proposing]: {
    id: proposing,
    agentKey: 'assistant',
    messages: [
      asked('Make me an agent for wholesale enquiries'),
      {
        id: 'a-1',
        role: 'assistant',
        parts: [
          {
            type: 'tool-findSimilar',
            toolCallId: 'call-find',
            state: 'output-available',
            input: { kind: 'agent', words: 'wholesale enquiries' },
            output: { yours: [], prebuilt: [], note: '' },
          },
          {
            type: 'tool-createAgent',
            toolCallId: 'call-agent',
            state: 'approval-requested',
            input: agentCard,
            approval: { id: 'approval-agent' },
          },
        ],
      },
    ],
  },
  [saved]: {
    id: saved,
    agentKey: 'assistant',
    messages: [
      asked('Yes, and add a bulk pricing skill for it'),
      {
        id: 'a-2',
        role: 'assistant',
        parts: [
          {
            type: 'tool-createAgent',
            toolCallId: 'call-agent-2',
            state: 'output-available',
            input: agentCard,
            output: {
              ok: true,
              done: 'Made “Wholesale helper”. It is a draft: try it on its page, then put it live.',
              link: '/agents/wholesale-helper',
              made: { kind: 'agent', name: 'Wholesale helper', link: '/agents/wholesale-helper' },
            },
          },
          {
            type: 'tool-planChanges',
            toolCallId: 'call-plan',
            state: 'output-available',
            input: { title: 'Make these 2 changes?' },
            output: {
              ok: true,
              done: '2 of 2 changes made.',
              steps: [
                {
                  label: 'Add the skill “Bulk pricing”',
                  status: 'done',
                  made: { kind: 'skill', name: 'Bulk pricing', link: `/agents/skills/${uuid(0xe2eb10)}` },
                },
                {
                  label: 'Add “Wholesale terms” to what the AI knows',
                  status: 'done',
                  made: { kind: 'knowledge', name: 'Wholesale terms', link: '/agents?tab=knowledge' },
                },
              ],
            },
          },
          { type: 'text', text: 'Done. Wholesale helper is a draft: try it before it takes chats.' },
        ],
      },
    ],
  },
}

async function mockChats(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/ai/assistant/chats',
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            json: [
              { id: saved, title: 'Bulk pricing skill', updatedAt: minutes(1), pinned: false },
              { id: proposing, title: 'Wholesale agent', updatedAt: minutes(3), pinned: false },
            ],
          })
        : route.fallback(),
  )
  for (const [id, chat] of Object.entries(chatsFor)) {
    await page.route(
      (url) => url.pathname === `/api/ai/assistant/chats/${id}`,
      (route) => route.fulfill({ json: chat }),
    )
    // No reply is being written: nothing to pick up.
    await page.route(
      (url) => url.pathname === `/api/ai/assistant/chats/${id}/stream`,
      (route) => route.fulfill({ status: 204 }),
    )
    await page.route(
      (url) => url.pathname === `/api/ai/assistant/chats/${id}/jobs`,
      (route) => route.fulfill({ json: [] }),
    )
  }
}

test('a new agent shows whole on its card before it is saved', async ({ page }) => {
  await mockChats(page)
  await page.goto(`/assistant/${proposing}`)

  await expect(page.getByText('Make the agent “Wholesale helper”?')).toBeVisible()
  // Its fields read as values, not as changes from nothing.
  const talksTo = page.getByRole('listitem').filter({ hasText: 'Talks to' })
  await expect(talksTo).toContainText('Customers')
  await expect(talksTo).not.toContainText('→')
  await expect(page.getByText('Wholesale prices, bulk orders and reseller enquiries')).toBeVisible()
  await expect(page.getByText('1. Ask what they want and how many')).toBeVisible()
  await expect(page.getByText('Starts as a draft: it takes no chats until you try it and put it live.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Decline', exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agent-card.png') })
})

test('what it made shows with Open, which goes to its page', async ({ page }) => {
  await mockChats(page)
  await page.goto(`/assistant/${saved}`)

  const agent = page.getByLabel('Wholesale helper', { exact: true })
  await expect(agent).toBeVisible()
  await expect(agent).toContainText('Agent')
  // A plan's steps each show what they made.
  const skill = page.getByLabel('Bulk pricing', { exact: true })
  await expect(skill).toContainText('Skill')
  await expect(page.getByLabel('Wholesale terms', { exact: true })).toContainText('Knowledge')
  await page.screenshot({ path: test.info().outputPath('made-cards.png') })

  await skill.getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(new RegExp(`/agents/skills/${uuid(0xe2eb10)}$`))

  await page.goto(`/assistant/${saved}`)
  await page.getByLabel('Wholesale helper', { exact: true }).getByRole('button', { name: 'Open' }).click()
  await expect(page).toHaveURL(/\/agents\/wholesale-helper$/)
})
