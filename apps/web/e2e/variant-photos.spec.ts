import { expect, test } from '@playwright/test'

type Product = {
  id: string
  name: string
  images: string[]
  variants: { id: string; label: string; image: string | null }[]
}

/** Variant photos (Shopify's): each option can point at one of the product's photos, for "show me the red one". */
test('an option gets its own photo, picked from the product’s photos', async ({ page }) => {
  const products = (await page.request.get('/api/products').then((r) => r.json())) as Product[]
  const product = products.find((p) => p.images.length >= 2 && p.variants.length >= 1)
  if (!product) throw new Error('The sample data needs a product with two photos')
  const variant = product.variants[0]!
  try {
    await page.goto(`/products/${product.id}`)
    await page.getByRole('button', { name: `Photo for ${variant.label}` }).click()
    await page.getByRole('menuitem', { name: 'Photo 2' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect
      .poll(async () => {
        const all = (await page.request.get('/api/products').then((r) => r.json())) as Product[]
        return all.find((p) => p.id === product.id)?.variants.find((v) => v.id === variant.id)?.image
      })
      .toBe(product.images[1])
    await expect(page.getByRole('button', { name: `Photo for ${variant.label}` }).locator('img')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('variant-photo.png') })

    // Only the product's own photos can be picked.
    const wrong = await page.request.put(`/api/products/${product.id}/variants/${variant.id}/photo`, {
      data: { image: '/uploads/someone-else.jpg' },
    })
    expect(wrong.status()).toBe(400)
  } finally {
    await page.request.put(`/api/products/${product.id}/variants/${variant.id}/photo`, {
      data: { image: variant.image },
    })
  }
})
