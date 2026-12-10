import type { ConversationListItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/** A 1024×768 laptop: the narrow rail with Settings in sight, and Esc that closes only what's on top. */
test.use({ viewport: { width: 1024, height: 768 } })

test('every page in the rail fits on a laptop screen', async ({ page }) => {
  await page.goto('/orders')
  const rail = page.getByRole('navigation', { name: 'Main' })
  for (const name of ['Home', 'Orders', 'Marketing', 'Reports', 'Settings']) {
    await expect(rail.getByRole('link', { name: new RegExp(`^${name}`) })).toBeInViewport()
  }
  // Names hide on a short screen and come back on a tall one.
  await expect(rail.getByRole('link', { name: /^Orders/ })).toHaveAttribute('title', 'Orders')
  await page.screenshot({ path: test.info().outputPath('laptop.png') })
  await page.setViewportSize({ width: 1024, height: 1100 })
  await expect(rail.getByText('Orders', { exact: true })).toBeVisible()
})

test('Esc closes the details sheet, not the chat under it', async ({ page }) => {
  const chats = (await page.request
    .get('/api/conversations?status=all')
    .then((r) => r.json())) as ConversationListItem[]
  const chat = chats[0]
  if (!chat) throw new Error('The sample data needs a chat')
  await page.goto(`/inbox/${chat.id}`)
  await page.getByRole('button', { name: 'Details', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/inbox/${chat.id}`))
  // With nothing on top, Esc closes the chat as before.
  await page.keyboard.press('Escape')
  await expect(page).not.toHaveURL(new RegExp(`/inbox/${chat.id}`))
})
