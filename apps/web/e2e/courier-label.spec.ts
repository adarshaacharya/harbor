import type { OrderView } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * A courier that makes its own shipping label with the booking (Shiprocket) shows Print label on the order, next to
 * its tracking. The label link is added to a sample sent order's answer here, so no courier is booked.
 */
test('a booked order with the courier’s label shows Print label', async ({ page }) => {
  const sent = (await page.request.get('/api/orders?status=fulfilled').then((r) => r.json())) as OrderView[]
  const order = sent[0]
  if (!order) throw new Error('The sample data needs a sent order')
  const label = 'https://labels.example/shiprocket/E2E.pdf'
  await page.route(`**/api/orders?number=${order.number}`, async (route) => {
    const res = await route.fetch()
    const [o] = (await res.json()) as OrderView[]
    return route.fulfill({
      json: [{ ...o, courier: 'Shiprocket', trackingNumber: '14326421307048', labelUrl: label }],
    })
  })
  await page.goto(`/orders?order=${order.number}`)
  const print = page.getByRole('link', { name: 'Print label' })
  await expect(print).toBeVisible()
  await expect(print).toHaveAttribute('href', label)
  await expect(print).toHaveAttribute('target', '_blank')
  await page.screenshot({ path: test.info().outputPath('courier-label.png') })
})
