import { expect, test } from '@playwright/test'

/**
 * Per-skill numbers over versions (Gorgias's): a skill's history shows, for each version, how often the AI followed
 * it and how those chats ended. The sample data has a skill changed once, followed in a chat that then bought.
 */
test('a skill’s history shows how each version did', async ({ page }) => {
  await page.goto('/agents?tab=skills')
  await page
    .getByRole('button', { name: /Matching dupatta/ })
    .first()
    .click()
  // Versions are on the skill's page, beside it.
  await page.getByRole('button', { name: 'Versions' }).click()
  await expect(page.getByRole('dialog', { name: 'Versions' }).getByText('followed 1× · 1 bought')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('skill-numbers.png') })
})
