import type { OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A pre-order's deposit: the owner sets one on a product that takes pre-orders, on its page, and an order for it
 * when sold out asks that share first: the order says so. The product and order are removed afterwards.
 */
test('a pre-order asks the deposit the owner set', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const product = (await page.request
    .post('/api/products', {
      data: {
        name: `E2E deposit lehenga ${run}`,
        currency: 'NPR',
        preorderDays: 14,
        variants: [{ label: 'Default', price: 1500, stock: 0 }],
      },
    })
    .then((r) => r.json())) as ProductItem
  let orderId = ''
  try {
    await page.goto(`/products/${product.id}`)
    const deposit = page.getByLabel('Deposit for pre-orders (%)')
    await deposit.fill('50')
    await deposit.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: test.info().outputPath('deposit-field.png') })
    const saving = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(product.id))
    await page.getByRole('button', { name: 'Save changes' }).click()
    expect((await saving).ok()).toBe(true)
    const saved = (await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]
    expect(saved.find((p) => p.id === product.id)?.preorderDeposit).toBe(50)

    const priya = (
      (await page.request
        .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
        .then((r) => r.json())) as { items: { id: string }[] }
    ).items[0]
    if (!priya) throw new Error('The sample data needs Priya Rai')
    const variantId = product.variants[0]?.id
    if (!variantId) throw new Error('No variant')
    const placed = await page.request.post('/api/orders', {
      data: { contactId: priya.id, conversationId: null, items: [{ variantId, quantity: 2 }], confirm: true },
    })
    expect(placed.ok()).toBe(true)
    const made = (await placed.json()) as { id: string; number: number }
    orderId = made.id
    const [order] = (await page.request.get(`/api/orders?number=${made.number}`).then((r) => r.json())) as OrderView[]
    expect(order?.deposit).toBe(1500)

    await page.goto(`/orders?order=${made.number}`)
    await expect(page.getByText(/1,500 deposit first/).first()).toBeVisible()
    await page.waitForTimeout(500) // the order panel slides in
    await page.screenshot({ path: test.info().outputPath('preorder-deposit.png') })
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${product.id}`)
  }
})
