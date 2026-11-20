import { expect, test } from '@playwright/test'

/** A comment rule says what happens on a match: reply, ask me first, or send to the team (which needs no message). */
test('a comment rule can ask first or send comments to the team', async ({ page }) => {
  let saved: { route?: string; message?: string } | undefined
  await page.route('**/api/comments/rules', (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    saved = route.request().postDataJSON()
    return route.fulfill({ status: 201, json: { id: crypto.randomUUID() } })
  })
  await page.goto('/settings/comments')
  await page.getByRole('button', { name: 'New rule' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('tab', { name: 'Ask me first' }).click()
  await expect(dialog.getByText('The reply waits on Today for you to edit and send.')).toBeVisible()
  await dialog.getByRole('tab', { name: 'Send to team' }).click()
  await expect(dialog.getByText('Private message', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('comment-rule.png') })
  await dialog.getByRole('button', { name: 'Create rule' }).click()
  await expect.poll(() => saved?.route).toBe('team')
})
