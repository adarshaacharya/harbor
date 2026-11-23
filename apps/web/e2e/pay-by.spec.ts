import { expect, test } from '@playwright/test'

/**
 * Selling on credit with a day to pay by (Khatabook's due dates): set on the order, it shows on the payment line, and
 * once it's past and unpaid the customer's panel says how much is late and Money → To collect lists the order under
 * "Owed by customers" as late. A fresh customer, with the order cancelled after.
 */
test('an order with a pay-by day shows as late once the day has passed', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const customer = (await page.request
    .post('/api/contacts', { data: { name: `E2E Credit ${run}`, phone: `+97798${run}44` } })
    .then((r) => r.json())) as { id: string }
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && (p.variants[0]?.stock ?? 0) >= 1)
    ?.variants[0]
  if (!variant) throw new Error('The sample data needs a product in stock')
  const order = (await page.request
    .post('/api/orders', {
      data: {
        contactId: customer.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 1 }],
        confirm: true,
      },
    })
    .then((r) => r.json())) as { id: string; number: number; total: number }
  try {
    // Set from the order's payment line.
    await page.goto(`/orders?order=${order.number}`)
    await page.getByRole('button', { name: 'Pay by…' }).click()
    await page.getByRole('grid').getByRole('button').filter({ hasText: /^28$/ }).first().click()
    await expect(page.getByRole('button', { name: /^Pay by 28 \w{3}$/ })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('pay-by.png') })

    // Yesterday: it's late now.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const set = await page.request.put(`/api/orders/${order.id}/pay-by`, { data: { payBy: yesterday } })
    expect(set.ok()).toBe(true)
    const balance = (await page.request.get(`/api/contacts/${customer.id}/balance`).then((r) => r.json())) as {
      overdue: number
    }
    expect(balance.overdue).toBeCloseTo(order.total, 2)
    await page.goto(`/customers?customer=${customer.id}`)
    await expect(page.getByRole('region', { name: 'Owes' })).toContainText('past the day they said they’d pay')

    await page.goto('/money?tab=collect')
    const credit = page.getByRole('button', { name: /Owed by customers/ })
    await expect(credit).toContainText(/\d+ past the day they said/)
    await credit.click()
    await expect(
      page
        .getByRole('dialog')
        .getByText(/Was due \d+ \w{3}/)
        .first(),
    ).toBeVisible()
    await page.waitForTimeout(400) // the sheet slides in
    await page.screenshot({ path: test.info().outputPath('owed-by-customers.png') })
  } finally {
    await page.request.post(`/api/orders/${order.id}/cancel`, { data: {} })
  }
})
