import { expect, test } from '@playwright/test'

/**
 * Snoozing a chat takes it out of the active inbox until then; the Snoozed view lists it, and Bring back returns it.
 * On the sample data; brought back at the end so the chat stays where it was.
 */
test('a snoozed chat leaves the inbox and comes back', async ({ page }) => {
  await page.goto('/inbox')
  const priya = page.getByRole('link', { name: /Priya Rai/ }).first()
  await priya.click()
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Snooze' }).hover()
  await page.getByRole('menuitem', { name: '1 week' }).click()
  await expect(page.getByRole('region', { name: 'Conversation' }).getByText(/^Until /)).toBeVisible()
  await expect(page.getByRole('link', { name: /Priya Rai/ })).toHaveCount(0)

  await page.goto('/inbox?status=snoozed')
  await page
    .getByRole('link', { name: /Priya Rai/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Bring back' }).click()
  await page.goto('/inbox')
  await expect(page.getByRole('link', { name: /Priya Rai/ }).first()).toBeVisible()
})
