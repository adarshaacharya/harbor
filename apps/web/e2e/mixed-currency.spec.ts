import { formatMoney, formatMoneyTotals, type OrdersSummary, type OrderView, type ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A shop that sells in NPR takes an order in USD. Money in different currencies is never added together or relabelled:
 * the Orders "To confirm" stat and the day's group show the USD amount beside any NPR, and the customer's "Spent"
 * shows it in USD too. The product is removed and the order cancelled afterwards.
 */
test('orders and customers keep each currency apart', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const product = (await page.request
    .post('/api/products', {
      data: { name: `E2E dollars ${run}`, currency: 'USD', variants: [{ label: 'Default', price: 4321, stock: 5 }] },
    })
    .then((r) => r.json())) as ProductItem
  let order: OrderView | undefined
  try {
    const priya = (
      (await page.request
        .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
        .then((r) => r.json())) as { items: { id: string }[] }
    ).items[0]
    if (!priya) throw new Error('The sample data needs Priya Rai')
    const placed = await page.request.post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: product.variants[0]?.id, quantity: 1 }],
        confirm: false,
      },
    })
    expect(placed.ok(), await placed.text()).toBe(true)
    order = (await placed.json()) as OrderView
    expect(order.currency).toBe('USD')
    expect(order.status).toBe('pending')

    await page.goto('/orders')
    const toConfirm = page.getByRole('button', { name: /^To confirm/ })
    // The stat matches the server's per-currency totals; other tests can change orders meanwhile, so it re-reads.
    await expect(async () => {
      const summary = (await page.request.get('/api/orders/summary').then((r) => r.json())) as OrdersSummary
      expect(summary.pending.totals.USD).toBeGreaterThan(0)
      await expect(toConfirm).toContainText(formatMoneyTotals(summary.pending.totals, summary.currency), {
        timeout: 1000,
      })
    }).toPass({ timeout: 15_000 })
    await expect(toConfirm).toContainText(/USD [\d,.]+/)
    await page.getByPlaceholder(/Order #, customer/).fill(product.name)
    await expect(page.getByRole('row').filter({ hasText: `#${order.number}` })).toBeVisible()
    await expect(page.getByText(`1 order · ${formatMoney(order.total, 'USD')}`)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('orders-mixed-currency.png') })

    await page.goto('/customers')
    await page.getByPlaceholder('Name, phone or email').fill('Priya Rai')
    const row = page.getByRole('row').filter({ hasText: 'Priya Rai' }).first()
    await expect(row).toContainText(/USD [\d,.]+/)
    await page.screenshot({ path: test.info().outputPath('customers-mixed-currency.png') })
  } finally {
    if (order) await page.request.post(`/api/orders/${order.id}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${product.id}`)
  }
})
