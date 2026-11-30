import { expect, test } from '@playwright/test'

/**
 * What a customer owes (OkCredit's, Khatabook's khata): the rest due on their confirmed orders, and money they pay
 * toward it settling the oldest first. A fresh customer, with both orders cancelled after.
 */
test('a customer’s balance adds up, and a payment settles the oldest order first', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const customer = (await page.request
    .post('/api/contacts', { data: { name: `E2E Owes ${run}`, phone: `+97798${run}33` } })
    .then((r) => r.json())) as { id: string }
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && (p.variants[0]?.stock ?? 0) >= 2)
    ?.variants[0]
  if (!variant) throw new Error('The sample data needs a product in stock')
  const ids: string[] = []
  const totals: number[] = []
  try {
    for (let i = 0; i < 2; i++) {
      const o = (await page.request
        .post('/api/orders', {
          data: {
            contactId: customer.id,
            conversationId: null,
            items: [{ variantId: variant.id, quantity: 1 }],
            confirm: true,
          },
        })
        .then((r) => r.json())) as { id: string; total: number }
      ids.push(o.id)
      totals.push(o.total)
    }
    const owed = totals[0]! + totals[1]!
    await page.goto(`/customers?customer=${customer.id}`)
    const section = page.getByRole('region', { name: 'Owes' })
    await expect(section).toContainText('Owes')
    await page.screenshot({ path: test.info().outputPath('customer-balance.png') })

    // Pays a bit more than the first order: it's settled, the rest goes on the second.
    const pay = totals[0]! + 10
    await section.getByRole('button', { name: 'Record payment' }).click()
    await section.getByLabel('Amount received').fill(String(pay))
    await section.getByRole('button', { name: 'Record', exact: true }).click()
    await expect(page.getByText(/Recorded on orders #\d+, #\d+/)).toBeVisible()
    const after = (await page.request.get(`/api/contacts/${customer.id}/balance`).then((r) => r.json())) as {
      owed: number
      orders: { id: string }[]
    }
    expect(after.owed).toBeCloseTo(owed - pay, 2)
    expect(after.orders.map((o) => o.id)).toEqual([ids[1]])

    // More than they owe is refused.
    const over = await page.request.post(`/api/contacts/${customer.id}/payment`, { data: { amount: owed * 10 } })
    expect(over.status()).toBe(400)
  } finally {
    for (const id of ids) await page.request.post(`/api/orders/${id}/cancel`, { data: {} })
  }
})
