import type { AiResults } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Review › Results (Manifest's case-study numbers, from the shop's own data): solved alone and product
 * chats that ended in an order, month by month, and the orders the AI took. The old Reports › AI results link lands
 * here. On the sample data; nothing is changed.
 */
test('AI results shows six months of what the AI did on its own', async ({ page }) => {
  const results = (await page.request.get('/api/reports/ai').then((r) => r.json())) as AiResults
  expect(results.months).toHaveLength(6)
  await page.goto('/reports?view=ai')
  await expect(page).toHaveURL(/\/review\?tab=results/)
  await expect(page.getByText('Solved alone', { exact: true })).toBeVisible()
  await expect(page.getByText('Orders from the AI', { exact: true })).toBeVisible()
  await expect(page.getByText('Right answers', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Solved alone, by month' })).toBeVisible()
  // Product chats only once there are some.
  const productChats = results.months.some((m) => m.productChats > 0)
  await expect(page.getByRole('heading', { name: 'Product chats that ended in an order' })).toHaveCount(
    productChats ? 1 : 0,
  )
  await page.waitForTimeout(300)
  await page.screenshot({ path: test.info().outputPath('ai-results.png') })
})
