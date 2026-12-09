import type { OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A teammate edits an order not yet sent: one more of an item, a second product and a new address. They see what
 * changes first, then save; the order, its stock and its history follow. The products and order are removed after.
 */
test('a teammate edits a confirmed order', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const make = async (name: string, price: number) =>
    (await page.request
      .post('/api/products', {
        data: { name, currency: 'NPR', variants: [{ label: 'Default', price, stock: 5 }] },
      })
      .then((r) => r.json())) as ProductItem
  const kurta = await make(`E2E edit kurta ${run}`, 1500)
  const shawl = await make(`E2E edit shawl ${run}`, 800)
  const stockOf = async (id: string) =>
    ((await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]).find((p) => p.id === id)
      ?.variants[0]?.stock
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
        items: [{ variantId: kurta.variants[0]?.id, quantity: 1 }],
        address: 'Old street 1',
        city: 'Kathmandu',
        confirm: true,
        deliveryFee: 100,
      },
    })
    expect(placed.ok()).toBe(true)
    const made = (await placed.json()) as OrderView
    orderId = made.id
    expect(await stockOf(kurta.id)).toBe(4)

    await page.goto(`/orders?order=${made.number}`)
    await page.getByRole('button', { name: 'Edit order' }).click()
    // The order panel is a dialog too: this is the edit one.
    const dialog = page.getByRole('dialog').filter({ hasText: new RegExp(`(Edit|Change) order #${made.number}`) })
    await expect(dialog.getByText(`Edit order #${made.number}`)).toBeVisible()
    await dialog.getByRole('button', { name: `One more ${kurta.name}` }).click()
    await dialog.getByRole('button', { name: 'Add item' }).click()
    await page.getByPlaceholder('Search products…').fill(shawl.name)
    await page
      .getByRole('option', { name: new RegExp(shawl.name) })
      .first()
      .click()
    await dialog.getByLabel('Address').fill('New road 5')
    await dialog.getByRole('button', { name: 'Review changes' }).click()

    await expect(dialog.getByText(`Change order #${made.number}?`)).toBeVisible()
    await expect(dialog.getByText(/Items: .*×1 → .*×2/)).toBeVisible()
    await expect(dialog.getByText('Address: Old street 1 → New road 5')).toBeVisible()
    await expect(dialog.getByText(/Total: NPR 1,600 → NPR 3,900/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('edit-order-review.png') })
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect(dialog).toHaveCount(0)

    const [saved] = (await page.request.get(`/api/orders?number=${made.number}`).then((r) => r.json())) as OrderView[]
    expect(saved?.total).toBe(3900)
    expect(saved?.address).toBe('New road 5')
    expect(saved?.lines.map((l) => [l.productName, l.quantity]).sort()).toEqual(
      [
        [kurta.name, 2],
        [shawl.name, 1],
      ].sort(),
    )
    expect(await stockOf(kurta.id)).toBe(3)
    expect(await stockOf(shawl.id)).toBe(4)
    await expect(page.getByText(/Updated the order · .*Address: Old street 1 → New road 5/).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('edit-order-saved.png') })
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${kurta.id}`)
    await page.request.delete(`/api/products/${shawl.id}`)
  }
})
