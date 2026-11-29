import { expect, test } from '@playwright/test'

type Agent = { id: string; name: string }

/**
 * Try it shows which of the agent's own steps a reply followed and why it handed over, from the `data-followed` part
 * the reply ends with. The reply is mocked as the UI stream the server sends, so no AI is called. The agent is made
 * through the API and removed at the end.
 */
test('a Try it reply says which steps it followed and why it handed over', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as Agent[]
  for (const a of agents.filter((a) => a.name === 'Followed check')) await page.request.delete(`/api/agents/${a.id}`)
  const { id } = (await page.request
    .post('/api/agents', {
      data: {
        name: 'Followed check',
        kind: 'customer',
        topics: 'Returns',
        steps: ['Find the order.', 'Offer an exchange first.', 'Ask for a photo.'],
      },
    })
    .then((r) => r.json())) as { id: string }
  await page.request.put(`/api/agents/${id}`, { data: { handOver: ['They want their money back.'] } })

  const parts = [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Found your order. Want the next size up instead?' },
    { type: 'text-end', id: 't' },
    { type: 'finish-step' },
    { type: 'data-followed', data: { steps: [1, 2], handOver: 1 } },
    { type: 'finish' },
  ]
  await page.route('**/api/ai/playground/stream?agent=*', (route) =>
    route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
      body: `${parts.map((p) => `data: ${JSON.stringify(p)}\n\n`).join('')}data: [DONE]\n\n`,
    }),
  )

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/agents/${id}`)
  const tryIt = page.getByRole('complementary', { name: 'Try it' })
  await tryIt.getByLabel('Message as a customer').fill('The shirt is too small')
  await tryIt.getByRole('button', { name: 'Send' }).click()

  await expect(tryIt.getByText('Found your order. Want the next size up instead?')).toBeVisible()
  await expect(tryIt.getByText('step 1', { exact: true })).toHaveAttribute('title', 'Find the order.')
  await expect(tryIt.getByText('step 2', { exact: true })).toHaveAttribute('title', 'Offer an exchange first.')
  await expect(tryIt.getByText('They want their money back.')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('followed.png') })

  await page.request.delete(`/api/agents/${id}`)
})
