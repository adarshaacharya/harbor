import { expect, test } from '@playwright/test'

/**
 * The daily digest is an ordinary routine on the Routines page, on by default, made by the app rather than an agent:
 * no runbook to write and no AI to pay for. (What it sends is built from the same data as Home.)
 */
test('the daily digest is a routine the app makes, with no runbook or agent', async ({ page }) => {
  await page.goto('/routines')
  await page.getByText('Daily digest', { exact: true }).click()
  await expect(page.getByText('The app, so it costs no AI').first()).toBeVisible()
  await expect(page.getByText('What it sends')).toBeVisible()
  await expect(page.getByText('Read by the agent on every run')).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByText('Runbook', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('brief.png'), fullPage: true })
})
