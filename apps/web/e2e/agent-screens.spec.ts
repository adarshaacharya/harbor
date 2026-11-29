import { expect, test } from '@playwright/test'

/**
 * The Sales agent and the Operations agent each on one screen: what shapes them on the left, a chat beside them on the
 * right (Try it, or a chat with the agent), and Memory and Activity opening beside the page instead of as tabs. Old
 * `?tab=memory` links still open Memory. Nothing is sent, so no AI is called.
 */
test('the Sales and Operations agents fit on one screen with their chat beside them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.goto('/agents/sales')
  for (const part of ['How it talks', 'How it works'])
    await expect(page.getByRole('heading', { name: part }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Skills' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Model and cost' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Try it' }).getByLabel('Message as a customer')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sales.png') })

  await page.getByRole('button', { name: /^Memory/ }).click()
  await expect(page.getByRole('dialog', { name: 'Memory' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sales-memory.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Activity' }).click()
  await expect(page.getByRole('dialog', { name: 'Activity' }).getByText('Last 14 days')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto('/agents/assistant')
  await expect(page.getByRole('heading', { name: 'Steps', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'New job' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Chat' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('operations.png') })

  // A link from before the one-screen page still opens Memory.
  await page.goto('/agents/assistant?tab=memory')
  await expect(page.getByRole('dialog', { name: 'Memory' })).toBeVisible()
})
