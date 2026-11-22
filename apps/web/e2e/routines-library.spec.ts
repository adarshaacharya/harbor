import { expect, test } from '@playwright/test'

/** The Klaviyo-style flows a shop can add from Routines: reorder reminders and winning back past customers. */
test('reorder and win-back routines are ready to add', async ({ page }) => {
  await page.goto('/routines?tab=templates')
  await expect(page.getByText('Reorder reminders')).toBeVisible()
  await expect(page.getByText('Win back past customers')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('routine-templates.png'), fullPage: true })
})
