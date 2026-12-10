import type { OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A teammate takes an order by hand from a customer's panel: picks a product, sets two, and creates it confirmed;
 * stock follows. The product and order are removed afterwards.
 */
test('a teammate takes an order by hand', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const product = (await page.request
    .post('/api/products', {
      data: { name: `E2E hand order ${run}`, currency: 'NPR', variants: [{ label: 'Default', price: 700, stock: 5 }] },
    })
    .then((r) => r.json())) as ProductItem
  const priya = (
    (await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())) as { items: { id: string }[] }
  ).items[0]
  if (!priya) throw new Error('The sample data needs Priya Rai')
  let orderId = ''
  try {
    await page.goto(`/customers?customer=${priya.id}`)
    await page.getByRole('button', { name: 'New order' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'New order' })
    await dialog.getByRole('button', { name: 'Add item' }).click()
    await page.getByPlaceholder('Search products…').fill(product.name)
    await page
      .getByRole('option', { name: new RegExp(product.name) })
      .first()
      .click()
    await dialog.getByRole('button', { name: `One more ${product.name}` }).click()
    const creating = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/orders'))
    await dialog.getByRole('button', { name: 'Create and confirm' }).click()
    const made = (await (await creating).json()) as OrderView
    orderId = made.id
    expect(made.lines[0]?.quantity).toBe(2)
    const stock = ((await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]).find(
      (p) => p.id === product.id,
    )?.variants[0]?.stock
    expect(stock).toBe(3)
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${product.id}`)
  }
})

/**
 * The Orders page starts one too, for a customer who called or walked in: the owner picks them by name (the first
 * match is ready for Enter, not "New customer") and gets the same order form. Nothing is saved.
 */
test('an order can be started from the Orders page', async ({ page }) => {
  await page.goto('/orders')
  await page.getByRole('button', { name: 'New order' }).click()
  await page.getByPlaceholder('Who is the order for? Name or phone').fill('Priya Rai')
  await expect(page.getByRole('option', { name: /Priya Rai/ }).first()).toHaveAttribute('aria-selected', 'true')
  await page.screenshot({ path: test.info().outputPath('pick-customer.png') })
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'New order for Priya Rai' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('order-form.png') })
})
