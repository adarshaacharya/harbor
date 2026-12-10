import type { OrderView } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * The order's Tracking button runs the same change the Assistant makes when asked (set-tracking): one definition
 * for the button and the chat. Saved from the button, it's on the order; a bad link is refused by the shared input
 * check; an order that doesn't exist is refused by the shared check. The order's tracking is put back after.
 */
test('the Tracking button saves through the Assistant’s set-tracking change', async ({ page }) => {
  const sent = (await page.request.get('/api/orders?status=fulfilled').then((r) => r.json())) as OrderView[]
  const order = sent[0]
  if (!order) throw new Error('The sample data needs a sent order')
  const before = {
    courier: order.courier ?? undefined,
    trackingNumber: order.trackingNumber ?? undefined,
    trackingUrl: order.trackingUrl ?? undefined,
  }

  try {
    await page.goto(`/orders?order=${order.number}`)
    const detail = page.getByRole('dialog').or(page.locator('main'))
    await detail
      .getByRole('button', {
        name: before.courier || before.trackingNumber || before.trackingUrl ? 'Edit' : 'Add tracking',
      })
      .first()
      .click()
    await page.getByPlaceholder('Courier, e.g. DHL').fill('E2E Courier')
    await page.getByPlaceholder('Tracking number').fill('E2E-4242')
    await page.getByPlaceholder('Tracking link (https://…)').fill('https://track.example/E2E-4242')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Tracking saved · the AI shares it when asked')).toBeVisible()
    await expect(page.getByText('E2E Courier · E2E-4242').first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('tracking-saved.png') })

    const [saved] = (await page.request.get(`/api/orders?number=${order.number}`).then((r) => r.json())) as OrderView[]
    expect(saved).toMatchObject({
      courier: 'E2E Courier',
      trackingNumber: 'E2E-4242',
      trackingUrl: 'https://track.example/E2E-4242',
    })

    // The tool's own input check: a link that isn't a web link.
    const bad = await page.request.put(`/api/orders/${order.id}/tracking`, { data: { trackingUrl: 'ftp://nope' } })
    expect(bad.status()).toBe(400)
    expect((await bad.json()).error).toBe('Use a web link (https://…)')

    // The tool's check: no such order.
    const missing = await page.request.put('/api/orders/00000000-0000-4000-8000-000000000000/tracking', {
      data: { trackingNumber: 'X' },
    })
    expect(missing.status()).toBe(422)
    expect((await missing.json()).error).toBe('No order like that')
  } finally {
    const put = await page.request.put(`/api/orders/${order.id}/tracking`, { data: before })
    expect(put.ok()).toBe(true)
  }
})
