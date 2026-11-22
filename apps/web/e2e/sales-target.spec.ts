import { expect, test } from '@playwright/test'

/**
 * A monthly sales target (StoreClaw's shop goals): the owner sets it in Settings → Shop, and Today shows how the
 * month is going against it and what's needed a day. Cleared again at the end.
 */
test('a monthly sales target shows on Today', async ({ page }) => {
  const before = (await page.request.get('/api/workspace').then((r) => r.json())) as { salesTarget: number | null }
  try {
    await page.goto('/settings/shop')
    await page.getByLabel('Monthly sales target').fill('900000000')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Shop settings saved')).toBeVisible()

    await page.goto('/today')
    const month = page.getByRole('region', { name: 'Since yesterday' })
    await expect(month).toContainText('This month')
    await expect(month).toContainText('of NPR 900,000,000')
    await expect(month).toContainText('a day to go')
    await page.screenshot({ path: test.info().outputPath('sales-target.png') })
  } finally {
    await page.request.patch('/api/workspace', { data: { salesTarget: before.salesTarget } })
  }
})
