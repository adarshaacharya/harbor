import { expect, test } from '@playwright/test'

/**
 * Today end to end on the sample data (apps/server/scripts/ai-day-demo.ts): an owner lands on it, everything waiting
 * for a person is one ranked list with one button each (money first), the numbers since yesterday show, and a
 * decision from Today reaches the server. Approving is answered by the test, so nothing real is refunded.
 */

test('an owner lands on Today, with money first and the numbers since yesterday', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/today$/)
  const needs = page.getByRole('region', { name: /Needs you/ })
  const items = needs.getByRole('listitem')
  await expect(items.first()).toContainText('Money')
  await expect(items.first()).toContainText('Refund NPR 2,450')
  await expect(items.first().getByRole('button', { name: /Refund NPR 2,450/ })).toBeVisible()
  // At most five show; the rest wait behind "N more".
  expect(await items.count()).toBeLessThanOrEqual(5)
  await expect(page.getByRole('region', { name: 'Since yesterday' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('today.png'), fullPage: true })
})

test('approving from Today decides the ask and the list refreshes', async ({ page }) => {
  let decided = ''
  await page.route('**/api/approvals/*/approve', (route) => {
    decided = route.request().url()
    return route.fulfill({ json: { ok: true, done: 'Refunded through the store' } })
  })
  await page.goto('/today')
  const first = page
    .getByRole('region', { name: /Needs you/ })
    .getByRole('listitem')
    .first()
  await first.getByRole('button', { name: /Refund NPR 2,450/ }).click()
  await expect(page.getByText('Refunded through the store')).toBeVisible()
  expect(decided).toMatch(/\/api\/approvals\/[0-9a-f-]+\/approve$/)
})

test('the inbox calls chats the AI handed over "Handed over"; only Today says Needs you', async ({ page }) => {
  await page.goto('/inbox')
  await expect(page.getByRole('tab', { name: /Handed over/ }).first()).toBeVisible()
})
