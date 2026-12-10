import { expect, test } from '@playwright/test'

/**
 * A broadcast to customers who match conditions (Klaviyo's segment builder): conditions read as sentences, joined
 * by all or any, and the count of who matches comes from the shop's real customers. The template list and a connected
 * WhatsApp number are answered by the test (the dev shop has neither); nothing is sent.
 */
test('a broadcast audience is built from conditions, with a live count', async ({ page }) => {
  await page.route('**/api/inboxes', async (route) => {
    const res = await route.fetch()
    const inboxes = (await res.json()) as { channel: string; connected: boolean; config: Record<string, unknown> }[]
    const whatsapp = inboxes.find((i) => i.channel === 'whatsapp')
    if (!whatsapp) throw new Error('The dev shop needs a WhatsApp inbox')
    whatsapp.connected = true
    whatsapp.config = { ...whatsapp.config, businessAccountId: '1234567890' }
    await route.fulfill({ response: res, json: inboxes })
  })
  await page.route('**/api/templates', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 't1',
            name: 'eid_sale',
            language: 'en',
            category: 'MARKETING',
            status: 'APPROVED',
            components: [{ type: 'BODY', text: 'Eid sale is on! 20% off everything.' }],
            rejectedReason: null,
            updatedAt: new Date().toISOString(),
          },
        ],
      },
    }),
  )
  const asked: unknown[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/api/broadcasts/audience') && r.method() === 'POST') asked.push(r.postDataJSON())
  })

  await page.goto('/broadcasts')
  await page
    .getByRole('button', { name: /New broadcast/ })
    .first()
    .click()
  await page.getByRole('radio', { name: /Customers who match/ }).check()
  await page.getByRole('button', { name: 'Add a condition' }).click()
  // The second condition: "Ordered at least 2 times".
  await page.getByRole('combobox', { name: 'Condition' }).nth(1).click()
  await page.getByRole('option', { name: 'Ordered at least' }).click()
  await page.getByRole('combobox', { name: 'Match' }).click()
  await page.getByRole('option', { name: 'any' }).click()
  await expect(page.getByRole('spinbutton', { name: 'times' })).toHaveValue('2')
  await expect
    .poll(() => asked.at(-1))
    .toEqual({
      type: 'match',
      match: 'any',
      conditions: [
        { field: 'group', is: 'vip' },
        { field: 'orders', atLeast: 2 },
      ],
    })
  await page.screenshot({ path: test.info().outputPath('audience.png') })
})
