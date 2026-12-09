import type { OrderProfit, OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Profit per order: a product that cost the shop 500 sells two at 900, so the order's panel shows 800 profit. Raising
 * the cost afterwards doesn't change it (each line keeps the cost it was sold at). An order with an item that has no
 * cost says so instead of guessing, and the Money page shows profit on sales. Products removed, orders cancelled.
 */
test('the owner sees what an order made', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const make = async (name: string) =>
    (await page.request
      .post('/api/products', {
        data: { name, currency: 'NPR', variants: [{ label: 'Default', price: 900, stock: 5 }] },
      })
      .then((r) => r.json())) as ProductItem
  const costed = await make(`E2E profit kurta ${run}`)
  const bare = await make(`E2E profit shawl ${run}`)
  const variant = costed.variants[0]?.id as string
  const setCost = (cost: number) =>
    page.request.put(`/api/products/${costed.id}/variants/${variant}/cost`, { data: { cost } })
  const made: OrderView[] = []
  try {
    await setCost(500)
    const priya = (
      (await page.request
        .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
        .then((r) => r.json())) as { items: { id: string }[] }
    ).items[0]
    if (!priya) throw new Error('The sample data needs Priya Rai')
    for (const product of [costed, bare]) {
      const placed = await page.request.post('/api/orders', {
        data: {
          contactId: priya.id,
          conversationId: null,
          items: [{ variantId: product.variants[0]?.id, quantity: 2 }],
          confirm: true,
        },
      })
      made.push((await placed.json()) as OrderView)
    }
    const [sold, unknown] = made as [OrderView, OrderView]

    await setCost(700)
    const profit = (await page.request.get(`/api/orders/${sold.id}/profit`).then((r) => r.json())) as OrderProfit
    expect(profit).toMatchObject({ sales: 1800, cost: 1000, profit: 800, uncosted: 0 })

    await page.goto(`/orders?order=${sold.number}`)
    const panel = page.getByRole('dialog').filter({ hasText: `#${sold.number}` })
    await expect(panel.getByText('Profit', { exact: true })).toBeVisible()
    await expect(panel.getByText('NPR 800')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: test.info().outputPath('order-profit.png') })

    await page.goto(`/orders?order=${unknown.number}`)
    await expect(page.getByText('No cost on 1 item')).toBeVisible()

    await page.goto('/money')
    await expect(page.getByText('Profit on sales')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('money-profit.png') })
  } finally {
    for (const o of made) await page.request.post(`/api/orders/${o.id}/cancel`, { data: {} })
    for (const p of [costed, bare]) await page.request.delete(`/api/products/${p.id}`)
  }
})
