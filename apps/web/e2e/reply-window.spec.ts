import { expect, test } from '@playwright/test'

/**
 * The free WhatsApp reply window on a chat (Delyt's countdown), on the sample data: Bikash's window closes in about
 * 90 minutes, so the chat's details show the time left, and the ad he tapped to start the chat.
 */
test('a chat shows how long its free reply window has left', async ({ page }) => {
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Bikash Karki/ })
    .first()
    .click()
  const show = page.getByRole('button', { name: 'Show details' })
  if (await show.isVisible()) await show.click()
  await expect(page.getByText(/^1h \d+m left$/)).toBeVisible()
  // He came from the shop's click-to-WhatsApp ad, linked.
  await expect(page.getByRole('link', { name: 'Ad: Eid sale: blue kurta set' })).toHaveAttribute(
    'href',
    'https://fb.me/sample-ad',
  )
  await page.screenshot({ path: test.info().outputPath('reply-window.png') })
})
