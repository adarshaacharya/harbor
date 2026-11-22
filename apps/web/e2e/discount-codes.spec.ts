import { expect, test } from '@playwright/test'

/**
 * The shop's own discount codes (Take App's, Bumpa's): the owner adds one in Settings; an order with it takes the
 * amount off in code; the same customer can't use it twice; the order shows the line. Cleaned up after.
 */
test('a discount code comes off the order once per customer', async ({ page }) => {
  await page.goto('/settings/discounts')
  await page.getByRole('button', { name: 'New code' }).click()
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill('e2etest10')
  await page.getByLabel('Percent').fill('10')
  await page.getByRole('button', { name: 'Add code' }).click()
  await expect(page.getByText('E2ETEST10', { exact: true })).toBeVisible()
  await expect(page.getByText('0 used')).toBeVisible()

  const priya = (
    await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())
  ).items[0] as { id: string } | undefined
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    durationMinutes: number | null
    synced: boolean
    variants: { id: string; stock: number; price: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && p.variants[0]!.stock >= 2)
    ?.variants[0]
  if (!priya || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')

  const order = (body: object) =>
    page.request.post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 2 }],
        confirm: false,
        ...body,
      },
    })
  const first = await order({ discountCode: 'e2eTest10' })
  expect(first.ok()).toBe(true)
  const { id: orderId, number } = (await first.json()) as { id: string; number: number }
  try {
    const placed = (await page.request.get(`/api/orders?status=pending`).then((r) => r.json())) as {
      id: string
      subtotal: number
      discount: number
      discountCode: string
      total: number
    }[]
    const mine = placed.find((o) => o.id === orderId)
    expect(mine?.discountCode).toBe('E2ETEST10')
    expect(mine?.discount).toBe(Math.round(variant.price * 2 * 10) / 100)
    expect(mine?.total).toBe(mine!.subtotal - mine!.discount)

    // Once per customer by default.
    const again = await order({ discountCode: 'E2ETEST10' })
    expect(again.ok()).toBe(false)
    expect(await again.text()).toContain('already used')

    await page.goto(`/orders?order=${number}`)
    await expect(page.getByText('Code E2ETEST10')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('discount-order.png') })
    await page.goto('/settings/discounts')
    await expect(page.getByText('1 used')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('discount-codes.png') })
  } finally {
    await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    const codes = (await page.request.get('/api/discounts').then((r) => r.json())) as { id: string; code: string }[]
    for (const c of codes.filter((c) => c.code === 'E2ETEST10')) await page.request.delete(`/api/discounts/${c.id}`)
  }
})
