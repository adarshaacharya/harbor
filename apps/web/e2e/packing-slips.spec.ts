import { expect, test } from '@playwright/test'

/** Packing (Shopify's, Zoho's): pick some open orders, print one pick list for the shelf and a slip per parcel. */
test('picked orders print a pick list and a slip each', async ({ page, context }) => {
  await page.goto('/orders?status=confirmed')
  const rows = page.getByRole('checkbox', { name: 'Select row' })
  await expect(rows.first()).toBeVisible()
  await rows.nth(0).click()
  await rows.nth(1).click()
  const [tab] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('link', { name: 'Packing slips' }).click(),
  ])
  await tab.waitForLoadState()
  await expect(tab.getByRole('heading', { name: 'Pick list' })).toBeVisible()
  await expect(tab.getByText('2 parcels')).toBeVisible()
  await expect(tab.getByRole('region', { name: /^Order \d+$/ })).toHaveCount(2)
  await tab.screenshot({ path: test.info().outputPath('packing.png'), fullPage: true })

  // With items: the pick list adds up each item across the parcels.
  const orders = (await page.request.get('/api/orders?status=confirmed').then((r) => r.json())) as {
    id: string
    lines: { quantity: number }[]
  }[]
  const withItems = orders.filter((o) => o.lines.length > 0).slice(0, 2)
  if (withItems.length === 0) throw new Error('The sample data needs a confirmed order with items')
  await page.goto(`/api/orders/packing?ids=${withItems.map((o) => o.id).join(',')}`)
  const pick = page.getByRole('region', { name: 'Pick list' })
  const taken = await pick.locator('tbody td.num').allInnerTexts()
  const units = withItems.flatMap((o) => o.lines).reduce((n, l) => n + l.quantity, 0)
  expect(taken.reduce((n, t) => n + Number(t), 0)).toBe(units)

  // Only real orders: nothing to pack gives an error, not an empty page.
  const none = await page.request.get('/api/orders/packing?ids=00000000-0000-0000-0000-000000000000')
  expect(none.status()).toBe(404)
})
