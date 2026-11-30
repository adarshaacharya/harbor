import { expect, test } from '@playwright/test'

/**
 * The approval card in a customer chat, on the sample data (apps/server/scripts/ai-day-demo.ts): it says what's at
 * stake and when it closes, and Approve can widen the yes for the agent that asked. Money never can. Approving is
 * answered by the test, so nothing real is booked or refunded.
 */

async function openChat(page: import('@playwright/test').Page, name: string) {
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: new RegExp(name) })
    .first()
    .click()
}

test('a held action shows its risk and deadline, and Approve can allow it for 30 days', async ({ page }) => {
  let sent: unknown
  await page.route('**/api/approvals/*/approve', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true, done: 'Booked', ruleId: crypto.randomUUID() } })
  })
  await openChat(page, 'Ram Thapa')
  const card = page
    .getByText('Book Pathao for 3 Kathmandu orders')
    .locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
  await expect(card.getByText('Medium risk')).toBeVisible()
  await expect(card.getByText(/Expires in/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('card.png') })

  await card.getByRole('button', { name: 'Approve for longer' }).click()
  await page.getByRole('menuitem', { name: /Always for Shop assistant/ }).hover()
  await page.getByRole('menuitem', { name: '30 days' }).click()
  await expect(page.getByText('It won’t ask for 30 days.')).toBeVisible()
  expect(sent).toEqual({ allow: { scope: 'agent', days: 30 } })
})

test('money is approved once, every time', async ({ page }) => {
  await openChat(page, 'Sita Gurung')
  const card = page.getByText(/Refund NPR 2,450/).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')
  await expect(card.getByText('Money', { exact: true })).toBeVisible()
  await expect(card.getByText('High risk')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Refund' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Approve for longer' })).toHaveCount(0)
})
