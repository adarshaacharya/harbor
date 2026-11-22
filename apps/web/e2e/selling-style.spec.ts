import { expect, test } from '@playwright/test'

/** The selling-style dial (Gorgias's): the owner picks how hard the sales agent sells, and it's kept. Set back after. */
test('the owner picks how the sales agent sells', async ({ page }) => {
  await page.goto('/agents/sales?tab=instructions')
  const promotional = page.getByRole('radio', { name: /Promotional/ })
  await promotional.check({ force: true })
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved. The AI uses it from the next reply.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('radio', { name: /Promotional/ })).toBeChecked()
  await page.screenshot({ path: test.info().outputPath('selling-style.png') })
  await page.request.patch('/api/ai/settings', { data: { sellingStyle: 'balanced' } })
})
