import { expect, test } from '@playwright/test'

/**
 * Suppliers (Prediko's): the owner adds who they buy from, picks them on a product, and the supplier shows how many
 * products come from them. Removed at the end, which leaves the product without a supplier.
 */
test('a supplier is added and picked on a product', async ({ page }) => {
  const name = 'Kathmandu Textiles (test)'
  const old = (await page.request.get('/api/suppliers').then((r) => r.json())) as { id: string; name: string }[]
  for (const s of old.filter((s) => s.name === name)) await page.request.delete(`/api/suppliers/${s.id}`)

  await page.goto('/products')
  await page.getByRole('link', { name: 'Suppliers' }).click()
  await expect(page).toHaveURL(/\/products\/suppliers/)
  await page.getByRole('button', { name: 'New supplier' }).click()
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Contact').fill('98000 00000')
  await page.getByLabel('Days to arrive').fill('7')
  await page.getByLabel('How you pay them').fill('50% upfront, rest on delivery')
  await page.getByRole('button', { name: 'Add supplier' }).click()
  // Its row in the list (the toast that says it was added is a list item too).
  const row = page
    .getByRole('listitem')
    .filter({ hasText: name })
    .filter({ hasText: /\d+ products?/ })
  await expect(row).toContainText('98000 00000 · 7 days to arrive · 50% upfront, rest on delivery')
  await expect(row).toContainText('0 products')

  const products = (await page.request.get('/api/products').then((r) => r.json())) as { id: string }[]
  const product = products[0]
  if (!product) throw new Error('The dev shop needs a product')
  await page.goto(`/products/${product.id}`)
  await page.getByRole('combobox', { name: 'Supplier' }).click()
  await page.getByRole('option', { name }).click()
  await expect(page.getByRole('combobox', { name: 'Supplier' })).toHaveText(name)
  const saving = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(product.id))
  await page.getByRole('button', { name: 'Save changes' }).click()
  expect((await saving).ok()).toBe(true)

  await page.goto('/products/suppliers')
  await expect(row).toContainText('1 product')
  await page.screenshot({ path: test.info().outputPath('suppliers.png') })
  await page.getByRole('button', { name: `Actions for ${name}` }).click()
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  await page.getByRole('button', { name: 'Remove' }).click()
  await expect(row).toHaveCount(0)
})
