import type { ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * The owner picks what goes well with a product on its page, and the AI suggests those. A pick is saved for real on a
 * sample product and kept after a reload, then removed; the product's picks are put back as they were afterwards.
 */
test('the owner picks what goes well with a product', async ({ page }) => {
  const list = (await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]
  const active = list.filter((p) => p.active)
  const [product, other] = active
  if (!product || !other) throw new Error('The sample data needs two products')
  const before = product.pairsWith
  await page.request.patch(`/api/products/${product.id}`, { data: { pairsWith: [] } })
  try {
    await page.goto(`/products/${product.id}`)
    const section = page.locator('section', { hasText: 'Goes well with' })
    await expect(section.getByText('The AI suggests these when customers choose it.')).toBeVisible()
    await section.getByRole('button', { name: 'Add' }).click()
    await page.getByPlaceholder('Find a product').fill(other.name)
    await page.getByRole('option', { name: other.name }).first().click()
    const saving = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(product.id))
    await page.getByRole('button', { name: 'Save changes' }).click()
    expect((await saving).ok()).toBe(true)
    await expect(section.getByRole('link', { name: other.name })).toBeVisible()
    await page.reload()
    await expect(section.getByRole('link', { name: other.name })).toBeVisible()
    await section.scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('goes-well-with.png') })
    await section.getByRole('button', { name: `Remove ${other.name}` }).click()
    const removing = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(product.id))
    await page.getByRole('button', { name: 'Save changes' }).click()
    await removing
    await expect(section.getByRole('link', { name: other.name })).toHaveCount(0)
    const saved = (await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]
    expect(saved.find((p) => p.id === product.id)?.pairsWith).toEqual([])
  } finally {
    await page.request.patch(`/api/products/${product.id}`, { data: { pairsWith: before } })
  }
})
