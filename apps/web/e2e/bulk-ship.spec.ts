import type { OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * The team ships two confirmed orders at once from the "To ship" list: ticks both, clicks "Ship 2", names the
 * courier and confirms. Both move to Shipped with that courier, and an order that already had its own courier keeps
 * it. The product is removed and the orders closed afterwards.
 */
test('the team marks several orders shipped at once', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const product = (await page.request
    .post('/api/products', {
      data: { name: `E2E bulk ship ${run}`, currency: 'NPR', variants: [{ label: 'Default', price: 800, stock: 5 }] },
    })
    .then((r) => r.json())) as ProductItem
  const made: OrderView[] = []
  try {
    const priya = (
      (await page.request
        .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
        .then((r) => r.json())) as { items: { id: string }[] }
    ).items[0]
    if (!priya) throw new Error('The sample data needs Priya Rai')
    for (let i = 0; i < 2; i++) {
      const placed = await page.request.post('/api/orders', {
        data: {
          contactId: priya.id,
          conversationId: null,
          items: [{ variantId: product.variants[0]?.id, quantity: 1 }],
          confirm: true,
        },
      })
      made.push((await placed.json()) as OrderView)
    }
    const [plain, booked] = made as [OrderView, OrderView]
    await page.request.put(`/api/orders/${booked.id}/tracking`, {
      data: { courier: 'Booked courier', trackingNumber: `TRK${run}` },
    })

    await page.goto('/orders?status=confirmed')
    await page.getByPlaceholder(/Order #, customer/).fill(product.name)
    for (const o of made) {
      const row = page.getByRole('row').filter({ hasText: `#${o.number}` })
      await row.getByRole('checkbox').check()
    }
    await page.getByRole('button', { name: 'Ship 2', exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText('Mark 2 orders as shipped?')).toBeVisible()
    await dialog.getByLabel('Courier').fill('Pathao')
    await page.waitForTimeout(300)
    await page.screenshot({ path: test.info().outputPath('bulk-ship.png') })
    const shipped = Promise.all(
      made.map((o) =>
        page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`${o.id}/fulfill`)),
      ),
    )
    await dialog.getByRole('button', { name: 'Mark shipped' }).click()
    for (const r of await shipped) expect(r.ok()).toBe(true)
    await expect(page.getByText('2 orders marked shipped')).toBeVisible()

    const get = async (o: OrderView) =>
      ((await page.request.get(`/api/orders?number=${o.number}`).then((r) => r.json())) as OrderView[])[0]
    const a = await get(plain)
    const b = await get(booked)
    expect(a?.status).toBe('fulfilled')
    expect(a?.courier).toBe('Pathao')
    expect(b?.status).toBe('fulfilled')
    expect(b?.courier).toBe('Booked courier')
    expect(b?.trackingNumber).toBe(`TRK${run}`)
  } finally {
    // Orders can't be deleted: shipped ones are closed as returned, the rest cancelled.
    for (const o of made) {
      const r = await page.request.post(`/api/orders/${o.id}/returned`, { data: { reason: 'E2E test' } })
      if (!r.ok()) await page.request.post(`/api/orders/${o.id}/cancel`, { data: {} })
    }
    await page.request.delete(`/api/products/${product.id}`)
  }
})
