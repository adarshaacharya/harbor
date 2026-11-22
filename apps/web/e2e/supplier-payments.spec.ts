import { expect, test } from '@playwright/test'

/**
 * Paying a supplier (Prediko's payment terms into the Money book): goods that arrived on an order cost what the
 * catalogue's cost prices say, the Money page lists what's still owed with the supplier's terms, and each payment is
 * an expense linked to the order, so an order can be paid in parts. Everything it made is removed at the end.
 */
test('a received order is owed to the supplier until it is paid, in parts', async ({ page }) => {
  const name = 'Payment test supplier'
  const terms = 'Half upfront, rest on delivery'
  const old = (await page.request.get('/api/suppliers').then((r) => r.json())) as { id: string; name: string }[]
  for (const s of old.filter((s) => s.name === name)) await page.request.delete(`/api/suppliers/${s.id}`)
  const supplier = await page.request
    .post('/api/suppliers', { data: { name, paymentTerms: terms } })
    .then((r) => r.json())
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    id: string
    variants: { id: string; stock: number }[]
  }[]
  const product = products.find((p) => p.variants.length > 0)
  const variant = product?.variants[0]
  if (!product || !variant) throw new Error('The dev shop needs a product with an option')
  const costs = (await page.request.get(`/api/products/${product.id}/costs`).then((r) => r.json())) as Record<
    string,
    number | null
  >
  const oldCost = costs[variant.id] ?? null
  const expenses = async () =>
    (
      (await page.request.get('/api/money?period=this-month').then((r) => r.json())) as {
        expenses: { id: string; note: string | null }[]
      }
    ).expenses.filter((e) => e.note === name)

  try {
    await page.request.put(`/api/products/${product.id}/variants/${variant.id}/cost`, { data: { cost: 500 } })
    const { id } = await page.request
      .post('/api/purchase-orders', {
        data: { supplierId: supplier.id, items: [{ variantId: variant.id, quantity: 4 }] },
      })
      .then((r) => r.json())
    await page.request.post(`/api/purchase-orders/${id}/place`)
    await page.request.post(`/api/purchase-orders/${id}/receive`, { data: {} })

    await page.goto('/money?tab=expenses')
    const owed = page.getByRole('region', { name: 'Owed to suppliers' }).getByRole('listitem').filter({ hasText: name })
    await expect(owed).toContainText(terms)
    await expect(owed).toContainText('2,000')
    await owed.getByRole('button', { name: 'Record payment' }).click()
    const dialog = page.getByRole('dialog', { name: `Pay ${name}` })
    await dialog.getByLabel('Amount').fill('1000')
    await dialog.getByRole('button', { name: 'Record payment' }).click()
    await expect(owed).toContainText('1,000')

    await page.goto('/products/suppliers')
    const order = page
      .getByRole('region', { name: 'Orders to suppliers' })
      .getByRole('listitem')
      .filter({ hasText: name })
      .first()
    await expect(order).toContainText('Costs NPR 2,000 · NPR 1,000 paid · Half upfront, rest on delivery')
    await order.getByRole('button', { name: 'Record payment' }).click()
    await page
      .getByRole('dialog', { name: `Pay ${name}` })
      .getByRole('button', { name: 'Record payment' })
      .click()
    await expect(order).toContainText('Costs NPR 2,000 · Paid')
    await expect(order.getByRole('button', { name: 'Record payment' })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('supplier-paid.png') })

    await page.goto('/money?tab=expenses')
    await expect(page.getByRole('region', { name: 'Owed to suppliers' }).getByText(name)).toHaveCount(0)
    expect(await expenses()).toHaveLength(2)
  } finally {
    for (const e of await expenses()) await page.request.delete(`/api/money/expenses/${e.id}`)
    await page.request.put(`/api/products/${product.id}/variants/${variant.id}/cost`, { data: { cost: oldCost } })
    await page.request.patch(`/api/products/${product.id}/variants/${variant.id}`, { data: { stock: variant.stock } })
    await page.request.delete(`/api/suppliers/${supplier.id}`)
  }
})
