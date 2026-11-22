import { expect, test } from '@playwright/test'

/**
 * An order to a supplier (Prediko's purchase orders), as the stock agent would draft it: the owner approves it on
 * the Suppliers page, then marks it received with what arrived (two short) and that much is added to stock. The supplier is removed and the
 * stock set back at the end.
 */
test('a drafted order to a supplier is approved and received into stock', async ({ page }) => {
  const name = 'Restock test supplier'
  const old = (await page.request.get('/api/suppliers').then((r) => r.json())) as { id: string; name: string }[]
  for (const s of old.filter((s) => s.name === name)) await page.request.delete(`/api/suppliers/${s.id}`)
  const supplier = await page.request
    .post('/api/suppliers', { data: { name, contact: '98000 11111' } })
    .then((r) => r.json())
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    id: string
    variants: { id: string; stock: number }[]
  }[]
  const product = products.find((p) => p.variants.length > 0)
  const variant = product?.variants[0]
  if (!product || !variant) throw new Error('The dev shop needs a product with an option')

  try {
    await page.request.post('/api/purchase-orders', {
      data: {
        supplierId: supplier.id,
        items: [{ variantId: variant.id, quantity: 12 }],
        message: 'Hello! Please send 12 pieces this week. Thank you.',
      },
    })
    await page.goto('/products/suppliers')
    const order = page
      .getByRole('region', { name: 'Orders to suppliers' })
      .getByRole('listitem')
      .filter({ hasText: name })
      .first()
    await expect(order).toContainText('Waiting for you')
    await expect(order).toContainText('× 12')
    await expect(order).toContainText('Please send 12 pieces this week')
    await order.getByRole('button', { name: 'Approve order' }).click()
    await expect(order).toContainText('Ordered')
    // Two short: the owner counts what came, and only that goes into stock.
    await order.getByRole('button', { name: 'Mark received' }).click()
    const arrived = page.getByRole('dialog', { name: `What arrived from ${name}` })
    await arrived.getByRole('textbox').fill('10')
    await arrived.getByRole('button', { name: 'Add to stock' }).click()
    await expect(order).toContainText('Received')
    await expect(order).toContainText('10/12')
    await page.screenshot({ path: test.info().outputPath('purchase-orders.png') })

    const now = (await page.request.get('/api/products').then((r) => r.json())) as typeof products
    expect(now.find((p) => p.id === product.id)?.variants.find((v) => v.id === variant.id)?.stock).toBe(
      variant.stock + 10,
    )
  } finally {
    await page.request.patch(`/api/products/${product.id}/variants/${variant.id}`, { data: { stock: variant.stock } })
    await page.request.delete(`/api/suppliers/${supplier.id}`)
  }
})
