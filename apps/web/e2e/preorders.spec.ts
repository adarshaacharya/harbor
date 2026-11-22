import { expect, test } from '@playwright/test'

/**
 * Pre-orders (Shopee's, Shopify's): a product set to take orders when sold out can still be ordered at zero stock;
 * confirming doesn't take stock it never had, and the order says it's a pre-order. A plain product at zero can't.
 */
test('a sold-out product taking pre-orders can still be ordered, without touching stock', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const make = async (name: string, preorderDays?: number) =>
    (await page.request
      .post('/api/products', {
        data: {
          name,
          currency: 'NPR',
          ...(preorderDays ? { preorderDays } : {}),
          variants: [{ label: 'Default', price: 1500, stock: 0 }],
        },
      })
      .then((r) => r.json())) as { id: string; variants: { id: string }[] }
  const pre = await make(`E2E made to order ${run}`, 7)
  const plain = await make(`E2E sold out ${run}`)
  const priya = (
    (await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())) as { items: { id: string }[] }
  ).items[0]
  if (!priya) throw new Error('The sample data needs Priya Rai')
  const order = (variantId: string) =>
    page.request.post('/api/orders', {
      data: { contactId: priya.id, conversationId: null, items: [{ variantId, quantity: 2 }], confirm: true },
    })
  let orderId = ''
  try {
    const refused = await order(plain.variants[0]!.id)
    expect(refused.ok()).toBe(false)
    expect(await refused.text()).toContain('out of stock')

    const placed = await order(pre.variants[0]!.id)
    expect(placed.ok()).toBe(true)
    const made = (await placed.json()) as { id: string; number: number }
    orderId = made.id
    const [got] = (await page.request.get(`/api/orders?number=${made.number}`).then((r) => r.json())) as {
      status: string
      lines: { preorder: boolean }[]
    }[]
    expect(got?.status).toBe('confirmed')
    expect(got?.lines[0]?.preorder).toBe(true)
    const products = (await page.request.get('/api/products').then((r) => r.json())) as {
      id: string
      variants: { stock: number }[]
    }[]
    expect(products.find((p) => p.id === pre.id)?.variants[0]?.stock).toBe(0)

    await page.goto(`/orders?order=${made.number}`)
    await expect(page.getByText('Pre-order: made or arriving later, not from stock')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('preorder.png') })
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${pre.id}`)
    await page.request.delete(`/api/products/${plain.id}`)
  }
})
