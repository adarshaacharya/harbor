import { expect, test } from '@playwright/test'

type Agent = { id: string; name: string; steps: string[]; handOver: string[] }

/**
 * An agent's steps and hand-over reasons are lists edited one line at a time: add, move, remove, then Save, and the
 * agent has exactly those lines in that order. Made through the API and removed at the end.
 */
test('steps and hand-over reasons are edited one line at a time', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as Agent[]
  for (const a of agents.filter((a) => a.name === 'Steps check')) await page.request.delete(`/api/agents/${a.id}`)
  const { id } = (await page.request
    .post('/api/agents', {
      data: {
        name: 'Steps check',
        kind: 'customer',
        topics: 'Checking steps',
        steps: ['Find the order.', 'Offer an exchange first.'],
      },
    })
    .then((r) => r.json())) as { id: string }

  await page.goto(`/agents/${id}?tab=instructions`)
  await expect(page.getByLabel('Step 1', { exact: true })).toHaveValue('Find the order.')

  // A new step at the end, moved up to second with Alt+↑.
  await page.getByRole('button', { name: 'Add step' }).click()
  await page.getByLabel('Step 3', { exact: true }).fill('Ask for a photo.')
  await page.getByLabel('Step 3', { exact: true }).press('Alt+ArrowUp')
  await expect(page.getByLabel('Step 2', { exact: true })).toHaveValue('Ask for a photo.')
  // One removed, and one reason to hand over.
  await page.getByLabel('Step 3', { exact: true }).hover()
  await page.getByRole('button', { name: 'Remove step 3' }).click()
  await page.getByRole('button', { name: 'Add a reason' }).click()
  await page.getByLabel('Reason 1', { exact: true }).fill('They want their money back.')
  await page.screenshot({ path: test.info().outputPath('steps.png') })
  // The first Save is the steps'; Never rules below have their own.
  await page.getByRole('button', { name: 'Save' }).first().click()

  await expect
    .poll(async () => {
      const list = (await page.request.get('/api/agents').then((r) => r.json())) as Agent[]
      const a = list.find((x) => x.id === id)
      return a && { steps: a.steps, handOver: a.handOver }
    })
    .toEqual({ steps: ['Find the order.', 'Ask for a photo.'], handOver: ['They want their money back.'] })

  await page.request.delete(`/api/agents/${id}`)
})
