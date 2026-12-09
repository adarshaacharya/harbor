import type { OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * The team tags an order on its panel ("gift wrap"), the tag shows in the Orders list and the list can be searched
 * by it; removing it works too. The product and order are removed afterwards.
 */
test('the team tags an order', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const tag = `Gift wrap ${run}`
  const product = (await page.request
    .post('/api/products', {
      data: { name: `E2E tag kurta ${run}`, currency: 'NPR', variants: [{ label: 'Default', price: 900, stock: 5 }] },
    })
    .then((r) => r.json())) as ProductItem
  let orderId = ''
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
        confirm: true,
      },
    })
    const made = (await placed.json()) as OrderView
    orderId = made.id

    await page.goto(`/orders?order=${made.number}`)
    await page.getByRole('button', { name: 'Tag', exact: true }).click()
    await page.getByPlaceholder('Gift wrap, fragile…').fill(tag)
    const saving = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`${made.id}/tags`))
    await page.getByRole('option', { name: `Add “${tag}”` }).click()
    expect((await saving).ok()).toBe(true)
    await expect(page.getByRole('button', { name: `Remove tag ${tag}` })).toBeVisible()

    await page.goto('/orders?status=all')
    await page.getByPlaceholder(/Order #, customer/).fill(tag)
    const row = page.getByRole('row').filter({ hasText: `#${made.number}` })
    await expect(row.getByText(tag)).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: /#\d+/ })).toHaveCount(1)
    await page.screenshot({ path: test.info().outputPath('order-tags.png') })
    await row.click()

    const removing = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`${made.id}/tags`))
    await page.getByRole('button', { name: `Remove tag ${tag}` }).click()
    await removing
    const [saved] = (await page.request.get(`/api/orders?number=${made.number}`).then((r) => r.json())) as OrderView[]
    expect(saved?.tags).toEqual([])
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${product.id}`)
  }
})
