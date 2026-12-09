import type { AiResults } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Reports › AI results (Manifest's case-study numbers, from the shop's own data): solved with no person and product
 * chats that ended in an order, month by month, the orders the AI took, and what customers ask about. On the sample
 * data; nothing is changed.
 */
test('AI results shows six months of what the AI did on its own', async ({ page }) => {
  const results = (await page.request.get('/api/reports/ai').then((r) => r.json())) as AiResults
  expect(results.months).toHaveLength(6)
  await page.goto('/reports')
  await page.getByRole('tab', { name: 'AI results' }).click()
  await expect(page).toHaveURL(/view=ai/)
  await expect(page.getByText('Solved with no person', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Orders the AI took')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Solved with no person, by month' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Product chats that ended in an order' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'What customers ask about' })).toBeVisible()
  await page.waitForTimeout(300)
  await page.screenshot({ path: test.info().outputPath('ai-results.png') })
  await page.getByRole('tab', { name: 'Overview' }).click()
  await expect(page.getByRole('tablist', { name: 'Time range' })).toBeVisible()
})
