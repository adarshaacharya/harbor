import { expect, test } from '@playwright/test'

/**
 * A stocktake (Prediko's): the owner counts a product on the shelf, sees the difference, saves only that change, and
 * can undo it. Products synced from the store aren't listed, since their stock comes from there.
 */
test('counting stock saves only the differences, and can be undone', async ({ page }) => {
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    id: string
    name: string
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; label: string; stock: number }[]
  }[]
  const product = products.find(
    (p) => !p.synced && !p.durationMinutes && p.variants.length === 1 && p.variants[0]!.stock >= 2,
  )
  const variant = product?.variants[0]
  // A synced product whose name no countable product shares, so searching it finds nothing to count.
  const countable = products.filter((p) => !p.synced && !p.durationMinutes)
  const synced = products.find(
    (p) => p.synced && !countable.some((c) => c.name.toLowerCase().includes(p.name.toLowerCase())),
  )
  if (!product || !variant) throw new Error('The sample data needs a product in stock that isn’t synced')
  const counted = variant.stock - 1
  const line = variant.label === 'Default' ? product.name : `${product.name} (${variant.label})`
  try {
    await page.goto('/products')
    await page.getByRole('button', { name: 'Count stock' }).click()
    const sheet = page.getByRole('dialog', { name: 'Count stock' })
    if (synced) await sheet.getByRole('searchbox').fill(synced.name)
    if (synced) await expect(sheet.getByText('No product matches.')).toBeVisible()
    await sheet.getByRole('searchbox').fill(product.name)
    await sheet.getByLabel(line, { exact: true }).fill(String(counted))
    await expect(sheet.getByText('-1', { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('stocktake.png') })
    await sheet.getByRole('button', { name: 'Save 1 change' }).click()
    await expect(page.getByText('Stock counted: 1 change')).toBeVisible()
    const after = (await page.request.get('/api/products').then((r) => r.json())) as typeof products
    expect(after.find((p) => p.id === product.id)?.variants[0]?.stock).toBe(counted)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByText('Undone')).toBeVisible()
    const undone = (await page.request.get('/api/products').then((r) => r.json())) as typeof products
    expect(undone.find((p) => p.id === product.id)?.variants[0]?.stock).toBe(variant.stock)
  } finally {
    await page.request.patch(`/api/products/${product.id}/variants/${variant.id}`, { data: { stock: variant.stock } })
  }
})
