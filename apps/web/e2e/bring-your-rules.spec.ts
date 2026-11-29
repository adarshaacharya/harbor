import { expect, test } from '@playwright/test'

type Agent = { id: string; name: string; steps: string[]; handOver: string[]; madeFrom: { id: string } | null }

const LINES = [
  'Returns within 7 days of delivery.',
  'Tags must be on.',
  'Offer an exchange first.',
  'Damaged items need a photo.',
  'Refunds are decided by the owner.',
  'Our shop is open 10 to 6.',
]
const draft = (extra: object = {}) => ({
  kind: 'customer',
  name: 'Rules returns check',
  icon: 'undo',
  job: 'Handles returns and exchanges',
  topics: 'Returns, exchanges, damaged items',
  notFor: 'Where a parcel is',
  steps: [
    { text: 'Check it was delivered in the last 7 days.', lines: [1] },
    { text: 'Check the tags are on.', lines: [2] },
    { text: 'Offer an exchange first.', lines: [3] },
    { text: 'Ask for a photo of a damaged item.', lines: [4] },
  ],
  handOver: [{ text: 'They want their money back.', lines: [5] }],
  never: [{ text: 'Promise a refund.', lines: [5] }],
  toolGroups: ['order-lookup', 'returns'],
  facts: [{ text: 'Returns within 7 days of delivery.', lines: [1] }],
  questions: [{ question: 'Who pays for return delivery?', lines: [1] }],
  tests: [{ customer: 'I got it 10 days ago, can I return it?', expect: 'Says it is past the 7 days' }],
  ...extra,
})

/**
 * "Bring your rules": a pasted policy is read into an agent (mocked here, so no AI is called), each part shows the
 * lines it came from, a gap comes back as a question whose answer is read in as a new line, and Create draft makes a
 * draft agent with its tests, with the rules kept as knowledge. Removed at the end.
 */
test('a pasted policy becomes a draft agent, each part linked to its lines', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as Agent[]
  for (const a of agents.filter((a) => a.name === 'Rules returns check'))
    await page.request.delete(`/api/agents/${a.id}`)

  let reads = 0
  await page.route('**/api/agents/rules/read', async (route) => {
    reads++
    const body = route.request().postDataJSON() as { text: string }
    const lines = body.text.split('\n')
    // The second read has the owner's answer as a seventh line, and no question left.
    await route.fulfill({
      json: {
        title: 'Returns policy',
        lines,
        draft:
          reads === 1
            ? draft()
            : draft({
                questions: [],
                facts: [...draft().facts, { text: 'The customer pays return delivery.', lines: [7] }],
              }),
      },
    })
  })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/agents/new')
  await page.getByRole('link', { name: 'Bring your rules' }).click()
  await page.getByLabel('What it is called').fill('Returns policy')
  await page.getByLabel('Your rules').fill(LINES.join('\n'))
  await page.getByRole('button', { name: 'Read it' }).click()

  // Each part says where it came from; hovering lights its line; line 6 (opening hours) wasn't used.
  await expect(page.getByLabel('Steps 3', { exact: true })).toHaveValue('Offer an exchange first.')
  await expect(page.getByText('5 of 6 lines used.', { exact: false })).toBeVisible()
  await page.getByLabel('Steps 3', { exact: true }).hover()
  await expect(page.locator('[data-line="3"]')).toHaveClass(/bg-ai-soft/)
  await page.screenshot({ path: test.info().outputPath('review.png') })

  // The gap: answered, read in as a new line, and the question is gone.
  await page.getByLabel('Your answer').fill('The customer pays')
  await page.getByRole('button', { name: 'Answer' }).click()
  await expect(page.locator('[data-line="7"]')).toContainText('Who pays for return delivery? The customer pays')
  await expect(page.getByRole('region', { name: 'A question' })).toBeHidden()

  // A step removed before creating.
  await page.getByLabel('Steps 2', { exact: true }).hover()
  await page.getByRole('button', { name: 'Remove steps 2' }).click()
  await page.getByRole('button', { name: 'Create draft' }).click()

  await expect(page).toHaveURL(/\/agents\/rules-returns-check/)
  await expect(page.getByRole('button', { name: 'Go live' })).toBeVisible()
  await expect(page.getByText('Made from')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Returns policy' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agent.png') })

  const made = ((await page.request.get('/api/agents').then((r) => r.json())) as Agent[]).find(
    (a) => a.name === 'Rules returns check',
  )
  expect(made?.steps).toEqual([
    'Check it was delivered in the last 7 days.',
    'Offer an exchange first.',
    'Ask for a photo of a damaged item.',
  ])
  expect(made?.handOver).toEqual(['They want their money back.'])
  const knowledge = (await page.request.get(`/api/knowledge/${made?.madeFrom?.id}`).then((r) => r.json())) as {
    content: string
  }
  expect(knowledge.content).toContain('Who pays for return delivery? The customer pays')

  await page.request.delete(`/api/agents/${made?.id}`)
  await page.request.delete(`/api/knowledge/${made?.madeFrom?.id}`)
})
