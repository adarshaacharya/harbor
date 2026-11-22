import { expect, test } from '@playwright/test'

/**
 * Boom's pipeline, agent-first: Customers shows Leads → New → Regular, then At risk and Lapsed, worked out from
 * orders and chats; a step narrows the list to it.
 */
test('the customer pipeline shows each stage and narrows the list', async ({ page }) => {
  await page.goto('/customers')
  const pipeline = page.getByRole('navigation', { name: 'Pipeline' })
  for (const step of ['Leads', 'New', 'Regular', 'At risk', 'Lapsed'])
    await expect(pipeline.getByRole('button', { name: new RegExp(`^${step} \\d+$`) })).toBeVisible()
  await pipeline.getByRole('button', { name: /^Regular \d+$/ }).click()
  await expect(page).toHaveURL(/segment=regular/)
  await page.screenshot({ path: test.info().outputPath('pipeline.png') })
})
