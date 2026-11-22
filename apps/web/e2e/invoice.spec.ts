import { expect, test } from '@playwright/test'

/** An order's invoice at a private link (Bumpa's, Take App's): opens from the order, prints, and the link lasts. */
test('an order opens its invoice, and the link stays the same', async ({ page, context }) => {
  const orders = (await page.request.get('/api/orders?status=confirmed').then((r) => r.json())) as {
    id: string
    number: number
    total: number
    lines: { productName: string }[]
  }[]
  const order = orders.find((o) => o.lines.length > 0)
  if (!order) throw new Error('The sample data needs a confirmed order with items')

  const first = (await page.request.post(`/api/orders/${order.id}/invoice`).then((r) => r.json())) as { url: string }
  const again = (await page.request.post(`/api/orders/${order.id}/invoice`).then((r) => r.json())) as { url: string }
  expect(again.url).toBe(first.url)

  await page.goto(`/orders?order=${order.number}`)
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Invoice' }).click()])
  await tab.waitForURL(first.url)
  await expect(tab.getByText(`Invoice #${order.number}`)).toBeVisible()
  await expect(tab.getByRole('cell', { name: order.lines[0]!.productName, exact: false }).first()).toBeVisible()
  await expect(tab.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible()
  await tab.screenshot({ path: test.info().outputPath('invoice.png'), fullPage: true })

  // Someone guessing a link gets nothing.
  const guess = await page.request.get(first.url.replace(/[^/]+$/, 'not-a-real-token'))
  expect(guess.status()).toBe(404)
})
