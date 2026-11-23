import { expect, test } from '@playwright/test'

/** A finished broadcast that missed some customers can go again to just them. The list is answered by the test. */
test('a broadcast can be sent again to the ones it failed to reach', async ({ page }) => {
  let retried = ''
  await page.route('**/api/broadcasts', (route) =>
    route.fulfill({
      json: [
        {
          id: 'b1',
          name: 'Dashain sale',
          status: 'sent',
          templateName: 'sale',
          inbox: { id: 'i1', name: 'WhatsApp' },
          audience: { type: 'all' },
          scheduledAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          createdBy: 'Test Owner',
          counts: {
            recipients: 50,
            pending: 0,
            sent: 46,
            delivered: 44,
            read: 30,
            failed: 4,
            replied: 6,
            orders: 2,
            sales: 5000,
          },
        },
      ],
    }),
  )
  await page.route('**/api/broadcasts/b1/retry-failed', (route) => {
    retried = route.request().url()
    return route.fulfill({ status: 201, json: { id: 'b2', count: 4 } })
  })
  await page.goto('/broadcasts')
  await page.getByRole('button', { name: 'Send again to the 4 that failed' }).click()
  await expect(page.getByText('Sending again to 4')).toBeVisible()
  expect(retried).toMatch(/\/broadcasts\/b1\/retry-failed$/)
})

/** What a broadcast sold: orders recipients placed within a week, from the real list, and shown per broadcast. */
test('a broadcast shows the orders it brought', async ({ page }) => {
  const real = (await page.request.get('/api/broadcasts').then((r) => r.json())) as {
    counts: { orders: number; sales: number }
  }[]
  for (const b of real) {
    expect(Number.isInteger(b.counts.orders)).toBe(true)
    expect(Number.isFinite(b.counts.sales)).toBe(true)
  }
  await page.route('**/api/broadcasts', (route) =>
    route.fulfill({
      json: [
        {
          id: 'b2',
          name: 'Tihar sale',
          status: 'sent',
          templateName: 'sale',
          inbox: { id: 'i1', name: 'WhatsApp' },
          audience: { type: 'all' },
          scheduledAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          createdBy: 'Test Owner',
          counts: {
            recipients: 20,
            pending: 0,
            sent: 20,
            delivered: 20,
            read: 12,
            failed: 0,
            replied: 5,
            orders: 3,
            sales: 7500,
          },
        },
      ],
    }),
  )
  await page.goto('/broadcasts')
  await expect(page.getByText('3 orders').first()).toBeVisible()
  await expect(page.getByText('3 orders within a week')).toBeVisible()
})

/** A broadcast that hit the WhatsApp number's daily limit says when it goes on. The list is answered by the test. */
test('a broadcast waiting for the daily limit says when it goes on', async ({ page }) => {
  const at = new Date(Date.now() + 3600_000)
  await page.route('**/api/broadcasts', (route) =>
    route.fulfill({
      json: [
        {
          id: 'b3',
          name: 'New arrivals',
          status: 'sending',
          templateName: 'arrivals',
          inbox: { id: 'i1', name: 'WhatsApp' },
          audience: { type: 'all' },
          scheduledAt: new Date().toISOString(),
          completedAt: null,
          waitingUntil: at.toISOString(),
          createdBy: 'Test Owner',
          counts: {
            recipients: 250,
            pending: 0,
            sent: 250,
            delivered: 240,
            read: 100,
            failed: 0,
            replied: 9,
            orders: 0,
            sales: 0,
          },
        },
      ],
    }),
  )
  await page.goto('/broadcasts')
  await expect(page.getByText(/Daily limit reached · goes on \d{1,2}:\d{2} (AM|PM)/).first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('broadcast-daily-limit.png') })
})
