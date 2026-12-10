import { expect, test } from '@playwright/test'

/**
 * WhatsApp account health (Delyt's): Settings → Channels shows the number's quality rating and daily limit as last
 * read, and warns when WhatsApp rates it low. The readings are given by the test (the worker reads them from Meta).
 */
test('a WhatsApp number shows its quality, and a low one warns', async ({ page }) => {
  let quality = 'YELLOW'
  await page.route('**/api/inboxes', async (route) => {
    const res = await route.fetch()
    const inboxes = (await res.json()) as { channel: string; connected: boolean; config: Record<string, unknown> }[]
    for (const i of inboxes.filter((i) => i.channel === 'whatsapp')) {
      i.connected = true
      i.config = {
        ...i.config,
        tokenHint: 'abcd',
        health: { quality, dailyLimit: 1000, status: 'CONNECTED', checkedAt: new Date().toISOString() },
      }
    }
    await route.fulfill({ response: res, json: inboxes })
  })
  await page.goto('/settings/channels')
  await expect(page.getByText(/quality Medium · 1,000 new chats a day/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('whatsapp-health.png') })
  quality = 'RED'
  await page.reload()
  await expect(
    page.getByText('Low quality: WhatsApp may limit or block this number. Send fewer broadcasts.'),
  ).toBeVisible()
})
