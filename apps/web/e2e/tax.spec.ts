import { expect, test } from '@playwright/test'

type Order = { id: string; subtotal: number; discount: number; tax: number; taxIncluded: boolean; total: number }

/**
 * Sales tax (Zoho's, Vyapar's): one rate for the shop, added on top or inside the prices, worked out in code on each
 * new order and shown on the invoice. Tax is turned off and the orders cancelled after.
 */
test('tax is added on top, or shown as included, on new orders and the invoice', async ({ page }) => {
  await page.goto('/settings/shop')
  const card = page.getByRole('region', { name: 'Tax' })
  await card.getByRole('switch', { name: 'Charge tax' }).click()
  await card.getByLabel('Rate %').fill('13')
  await card.getByLabel('Tax number').fill('600123456')
  // Added on top for the first order.
  await card.getByRole('switch', { name: 'Prices already include it' }).click()
  await card.getByRole('button', { name: 'Save tax' }).click()
  await expect(page.getByText('VAT on new orders')).toBeVisible()

  const priya = (
    (await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())) as { items: { id: string }[] }
  ).items[0]
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && (p.variants[0]?.stock ?? 0) >= 2)
    ?.variants[0]
  if (!priya || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')
  const place = async () => {
    const { id } = (await page.request
      .post('/api/orders', {
        data: {
          contactId: priya.id,
          conversationId: null,
          items: [{ variantId: variant.id, quantity: 1 }],
          confirm: false,
        },
      })
      .then((r) => r.json())) as { id: string }
    const list = (await page.request.get('/api/orders?status=pending').then((r) => r.json())) as Order[]
    const found = list.find((x) => x.id === id)
    if (!found) throw new Error('The order just placed is missing')
    return found
  }
  const ids: string[] = []
  try {
    const added = await place()
    ids.push(added.id)
    expect(added.taxIncluded).toBe(false)
    expect(added.tax).toBeCloseTo(Math.round(added.subtotal * 13) / 100, 2)
    expect(added.total).toBeCloseTo(added.subtotal + added.tax, 2)

    const { url } = (await page.request.post(`/api/orders/${added.id}/invoice`).then((r) => r.json())) as {
      url: string
    }
    await page.goto(url)
    await expect(page.getByText('VAT 13%')).toBeVisible()
    await expect(page.getByText('VAT no. 600123456')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('invoice-tax.png') })

    await page.request.put('/api/workspace/tax', {
      data: { tax: { name: 'VAT', rate: 13, pricesInclude: true, number: '600123456' } },
    })
    const included = await place()
    ids.push(included.id)
    expect(included.taxIncluded).toBe(true)
    expect(included.tax).toBeCloseTo(Math.round(((included.subtotal * 13) / 113) * 100) / 100, 2)
    expect(included.total).toBeCloseTo(included.subtotal, 2)
  } finally {
    for (const id of ids) await page.request.post(`/api/orders/${id}/cancel`, { data: {} })
    await page.request.put('/api/workspace/tax', { data: { tax: null } })
  }
})
