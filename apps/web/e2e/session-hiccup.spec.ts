import { expect, test } from '@playwright/test'

/**
 * A failed session check (the server restarting, a 502) isn't being signed out: the app tries again and stays where
 * it was, and if the server stays down it says so and offers to try again, never the sign-in page.
 */
test('a server hiccup does not sign the owner out', async ({ page }) => {
  let failures = 2
  await page.route('**/api/auth/get-session**', (route) => {
    if (failures-- > 0) return route.fulfill({ status: 502, body: 'Bad Gateway' })
    return route.fallback()
  })
  await page.goto('/orders')
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
  expect(page.url()).not.toContain('/sign-in')
})

test('a server that stays down shows try again, not sign-in', async ({ page }) => {
  await page.route('**/api/auth/get-session**', (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }))
  await page.goto('/orders')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 15_000 })
  expect(page.url()).not.toContain('/sign-in')
  await page.screenshot({ path: test.info().outputPath('server-down.png') })
})
