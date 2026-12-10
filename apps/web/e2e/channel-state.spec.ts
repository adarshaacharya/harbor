import { expect, test } from '@playwright/test'

type Inbox = { channel: string }

/** An inbox as the server lists it, holding sample chats. */
const inbox = (channel: string, connected: boolean) => ({
  id: `sample-${channel}`,
  channel,
  name: `Sample ${channel}`,
  externalAccountId: `sample-${channel}`,
  aiEnabled: true,
  aiDrafts: false,
  createdAt: new Date().toISOString(),
  chats30d: 3,
  lastMessageAt: new Date().toISOString(),
  connected,
  problem: null,
  config: { tokenHint: null, businessAccountId: null, health: null },
})

/**
 * One rule for "can this channel send": a WhatsApp inbox holding sample chats but no token reads as not connected on
 * Settings › Channels, Templates and Broadcasts alike, each pointing to the step that works. A Meta account saved
 * without a token hint never prints "null". The WhatsApp inbox and the broadcast list are answered by the test.
 */
test('Channels, Templates and Broadcasts agree when WhatsApp isn’t connected', async ({ page }) => {
  await page.route('**/api/inboxes', async (route) => {
    const res = await route.fetch()
    const real = ((await res.json()) as Inbox[]).filter((i) => i.channel !== 'whatsapp')
    // WhatsApp with sample chats and no token; Instagram connected without a saved token hint.
    await route.fulfill({ response: res, json: [...real, inbox('whatsapp', false), inbox('instagram', true)] })
  })
  await page.route('**/api/broadcasts', (route) => route.fulfill({ json: [] }))

  await page.goto('/settings/channels')
  await expect(page.getByText('Not connected yet, so replies can’t be sent')).toBeVisible()
  await expect(page.getByText(/token …/)).toHaveCount(0)
  await expect(page.getByText(/\bnull\b/)).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('channels.png') })

  await page.goto('/broadcasts?tab=templates')
  await expect(page.getByText('WhatsApp isn’t connected yet')).toBeVisible()
  await expect(page.getByRole('button', { name: 'New template' })).toBeDisabled()
  await page.screenshot({ path: test.info().outputPath('templates.png') })
  await page.getByRole('link', { name: 'Settings → Channels' }).click()
  await expect(page).toHaveURL(/\/settings\/channels$/)

  await page.goto('/broadcasts')
  await expect(page.getByText('Connect WhatsApp to send broadcasts')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Make a template' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Connect WhatsApp' }).click()
  await expect(page).toHaveURL(/\/settings\/channels$/)
})

/** Routine reports are Markdown; the bell shows their words. A run that failed on the AI key opens the AI settings. */
test('the bell shows plain words, and an expired key opens the AI settings', async ({ page }) => {
  const at = new Date().toISOString()
  const item = (id: string, body: string) => ({
    id,
    kind: 'routine',
    actor: { type: 'ai', name: null },
    conversation: null,
    order: null,
    routineId: null,
    chatId: null,
    taskId: null,
    approvalId: null,
    body,
    read: false,
    createdAt: at,
  })
  await page.route('**/api/notifications', (route) =>
    route.fulfill({
      json: {
        unread: 2,
        items: [
          item(
            '00000000-0000-4000-8000-000000000001',
            'Today brief\n**Today at Kathmandu Kurta House**\nNo sales since yesterday.\n\n**Needs you · 9**',
          ),
          item('00000000-0000-4000-8000-000000000002', 'Morning check\nIt failed: API key expired.'),
        ],
      },
    }),
  )
  await page.route('**/api/notifications/read', (route) => route.fulfill({ json: { ok: true } }))

  await page.goto('/home')
  await page.getByRole('button', { name: /^Notifications/ }).click()
  const bell = page.locator('[data-slot="popover-content"]')
  await expect(bell.getByText(/Today at Kathmandu Kurta House/)).toBeVisible()
  await expect(bell).not.toContainText('**')
  await page.screenshot({ path: test.info().outputPath('bell.png'), animations: 'disabled' })
  await bell.getByRole('button', { name: /Morning check/ }).click()
  await expect(page).toHaveURL(/\/settings\/ai-model$/)
})
