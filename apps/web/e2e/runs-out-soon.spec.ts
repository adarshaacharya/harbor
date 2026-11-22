import { expect, test } from '@playwright/test'

/**
 * Stock forecast (Prediko's): a size that keeps selling and would run out within two weeks at its pace shows under
 * Products → Runs out soon. The test sells 3 of a product, leaves 1 in stock, then cancels the order and puts the
 * stock back.
 */
test('a size selling faster than its stock lasts shows under Runs out soon', async ({ page }) => {
  const priya = (
    await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())
  ).items[0] as { id: string } | undefined
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    id: string
    name: string
    active: boolean
    durationMinutes: number | null
    synced: boolean
    variants: { id: string; stock: number }[]
  }[]
  const product = products.find(
    (p) => p.active && !p.synced && !p.durationMinutes && p.variants.length === 1 && p.variants[0]!.stock >= 5,
  )
  const variant = product?.variants[0]
  if (!priya || !product || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')

  const { id: orderId } = await page.request
    .post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 3 }],
        confirm: false,
      },
    })
    .then((r) => r.json())
  try {
    await page.request.patch(`/api/products/${product.id}/variants/${variant.id}`, { data: { stock: 1 } })
    await page.goto('/products')
    await page.getByRole('tab', { name: /Runs out soon/ }).click()
    await expect(page.getByText(product.name, { exact: true }).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('runs-out-soon.png') })
  } finally {
    await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    await page.request.patch(`/api/products/${product.id}/variants/${variant.id}`, { data: { stock: variant.stock } })
  }
})
