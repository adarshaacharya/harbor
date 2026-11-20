import { expect, test } from '@playwright/test'

/**
 * After a teammate replies in a chat, the AI holds back there for an hour so it doesn't talk over them; the chat says
 * when it's back, and "Resume now" brings it back sooner. On the sample data, where Mina's chat was just answered.
 */
test('a chat a teammate just answered says when the AI is back, and can resume now', async ({ page }) => {
  let resumed: unknown
  await page.route('**/api/conversations/*', (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    resumed = route.request().postDataJSON()
    return route.fulfill({ json: {} })
  })
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Mina Lama/ })
    .first()
    .click()
  const status = page.getByRole('region', { name: 'Conversation' })
  await expect(status.getByText(/back at \d\d:\d\d/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('paused.png') })
  await status.getByRole('button', { name: 'Resume now' }).click()
  await expect.poll(() => resumed).toEqual({ resumeAi: true })
})
