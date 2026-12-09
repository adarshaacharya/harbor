import type { DiscountCode, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A bundle (Manifest's Cross-Sell & Bundle): a discount code that works only when the order has every product it
 * names. The owner picks them under "Bought together"; the code is checked in code like the rest. Removed after.
 */
test('a discount code can need products bought together', async ({ page }) => {
  const catalogue = (await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]
  const [first, second] = catalogue.filter((p) => p.active)
  test.skip(!first || !second, 'The sample data needs two products')
  if (!first || !second) return
  await page.goto('/settings/discounts')
  await page.getByRole('button', { name: 'New code' }).click()
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill('e2eset10')
  await page.getByLabel('Percent').fill('10')
  await page.getByRole('button', { name: 'Bought together' }).click()
  await page.getByRole('option', { name: first.name, exact: true }).click()
  await page.getByRole('option', { name: second.name, exact: true }).click()
  await page.keyboard.press('Escape')
  await page.screenshot({ path: test.info().outputPath('bundle-code.png') })
  await page.getByRole('button', { name: 'Add code' }).click()
  await expect(page.getByText('E2ESET10', { exact: true })).toBeVisible()
  const codes = (await page.request.get('/api/discounts').then((r) => r.json())) as DiscountCode[]
  const made = codes.find((c) => c.code === 'E2ESET10')
  expect(made?.products.sort()).toEqual([first.id, second.id].sort())
  if (made) await page.request.delete(`/api/discounts/${made.id}`)
})
