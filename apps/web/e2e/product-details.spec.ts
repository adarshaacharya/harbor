import type { ProductDetailsNext, ProductDetailsSuggestion, ProductItem } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

const one = async (page: Page, id: string) =>
  ((await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]).find((p) => p.id === id)

/**
 * Product details (Manifest's Foundation: messy product text into fields). The AI's suggestion is mocked (it reads
 * the words and photo with the shop's model); saving is real. "Fill in details" goes product by product; a product's
 * own page can fill them in too. Details are cleared again after.
 */
test('the AI suggests a product’s details, the team checks and saves them', async ({ page }) => {
  const suggestion: ProductDetailsSuggestion = {
    details: [
      { name: 'Fabric', value: 'Cotton', from: 'text' },
      { name: 'Colour', value: 'Blue, white print', from: 'photo' },
    ],
  }
  await page.route('**/api/products/*/details/suggest', (route) => route.fulfill({ json: suggestion }))
  const next = (await page.request.get('/api/products/details/next').then((r) => r.json())) as ProductDetailsNext
  test.skip(!next.product, 'Every sample product already has details')
  const product = next.product as ProductItem
  try {
    await page.goto('/products')
    await page.getByRole('button', { name: 'Fill in details' }).click()
    const dialog = page.getByRole('dialog', { name: 'Fill in details' })
    await expect(dialog.getByText(`${next.done} of ${next.total} products have details`)).toBeVisible()
    await expect(dialog.getByText(product.name, { exact: true })).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Fabric value' })).toHaveValue('Cotton')
    await expect(dialog.getByText('from photo')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('fill-details.png') })
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog.getByText(`${next.done + 1} of ${next.total} products have details`)).toBeVisible()
    const saved = await one(page, product.id)
    expect(saved?.details).toEqual({ Fabric: 'Cotton', Colour: 'Blue, white print' })

    // On the product's own page: the details show, and one can be changed.
    await page.goto(`/products/${product.id}`)
    const details = page.getByRole('region', { name: 'Details' })
    await details.getByRole('textbox', { name: 'Fabric value' }).fill('Linen')
    const saving = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(product.id))
    await page.getByRole('button', { name: 'Save changes' }).click()
    expect((await saving).ok()).toBe(true)
    const after = await one(page, product.id)
    expect(after?.details.Fabric).toBe('Linen')
  } finally {
    await page.request.patch(`/api/products/${product.id}`, { data: { details: {} } })
  }
})
