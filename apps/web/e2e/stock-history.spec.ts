import { expect, test } from '@playwright/test'

type Move = { change: number; reason: string; ref: string | null; stockAfter: number }

/** Stock history (Zoho's, Odoo's): every change with why, written by the database, shown on the product. */
test('a sale and its cancellation show in the product’s stock history', async ({ page }) => {
  const priya = (
    (await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())) as { items: { id: string }[] }
  ).items[0]
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    id: string
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const product = products.find((p) => p.active && !p.synced && !p.durationMinutes && (p.variants[0]?.stock ?? 0) >= 2)
  const variant = product?.variants[0]
  if (!priya || !product || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')
  const { id, number } = (await page.request
    .post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 2 }],
        confirm: true,
      },
    })
    .then((r) => r.json())) as { id: string; number: number }
  await page.request.post(`/api/orders/${id}/cancel`, { data: {} })

  const moves = (await page.request.get(`/api/products/${product.id}/stock-history`).then((r) => r.json())) as Move[]
  const sold = moves.find((m) => m.reason === 'sale' && m.ref === `#${number}`)
  const back = moves.find((m) => m.reason === 'cancelled' && m.ref === `#${number}`)
  expect(sold?.change).toBe(-2)
  expect(back?.change).toBe(2)
  expect(back?.stockAfter).toBe(variant.stock)

  await page.goto(`/products/${product.id}`)
  const history = page.getByRole('region', { name: 'Stock history' })
  await expect(history.getByText(`Sold #${number}`)).toBeVisible()
  await expect(history.getByText(`Order cancelled #${number}`)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('stock-history.png') })
})
