import { expect, test } from '@playwright/test'

/**
 * The Agents page: a strip that says how the AI is doing (working now, handled alone, tests, spend), then each agent
 * with its line icon, where it works, its week and its cost. Captured wide, in dark mode and on a phone.
 */
test('the agents page shows how the AI is doing and each agent with its icon', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/agents')

  for (const label of ['Working now', 'Handled alone, 7 days', 'Tests passing', 'Spent this month']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  }
  await expect(page.getByRole('heading', { name: 'Talks to customers' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Works for you' })).toBeVisible()

  // Each agent wears a line icon, not a coloured letter.
  const sales = page.getByRole('link', { name: /Shop assistant/ })
  await expect(sales.locator('svg').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agents-wide.png') })

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: test.info().outputPath('agents-dark.png') })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // Phones: the strip scrolls sideways and each row keeps its status and cost under the name.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByText('Working now', { exact: true }).first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agents-phone.png'), fullPage: true })

  await page.setViewportSize({ width: 1440, height: 900 })
  await sales.click()
  await expect(page).toHaveURL(/\/agents\/sales/)
})
