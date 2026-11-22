import { expect, test } from '@playwright/test'

/** Orders as a spreadsheet for the accountant or a courier: one row each, filtered by status and dates. */
test('orders download as CSV from the Orders page', async ({ page }) => {
  await page.goto('/orders')
  await page.getByRole('button', { name: 'Export' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'All orders' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^orders-\d{4}-\d{2}-\d{2}\.csv$/)
  const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'))
  const [header, ...rows] = text.trim().split('\n')
  expect(header).toContain('number,placed_at,status,customer,phone,address,city,items')
  expect(rows.length).toBeGreaterThan(0)

  // Filters: only confirmed, and nothing from the far future.
  const confirmed = await page.request.get('/api/orders/export.csv?status=confirmed').then((r) => r.text())
  const statuses = confirmed
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split(',')[2])
  expect(statuses.every((s) => s === 'confirmed')).toBe(true)
  const none = await page.request.get('/api/orders/export.csv?from=2099-01-01').then((r) => r.text())
  expect(none.trim().split('\n')).toHaveLength(1)
})
