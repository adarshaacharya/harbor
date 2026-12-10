import { expect, test } from '@playwright/test'

/**
 * The Money page, kept to a glance: four numbers, the money asks waiting for the owner, then a tab each for what's
 * still to come in (cards, one per courier or payer), what came in and what it cost. A refund the AI is holding is
 * answered by the test, so nothing real is waiting. Captured wide and on a phone.
 */
test('the money page shows four numbers, what waits for the owner, and a tab per view', async ({ page }) => {
  await page.route('**/api/approvals', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              kind: 'refund',
              summary: 'Refund for return from #1234: NPR 900 · Wrong size',
              card: null,
              createdAt: new Date().toISOString(),
            },
          ],
        })
      : route.continue(),
  )
  await page.setViewportSize({ width: 1440, height: 900 })

  // Old links to the fees and expenses tabs open Costs.
  await page.goto('/money?tab=expenses')
  const tabs = page.getByRole('navigation', { name: 'Money' })
  await expect(tabs.getByRole('link', { name: /^Costs/ })).toHaveAttribute('aria-current', 'page')

  await page.goto('/money')
  for (const label of ['To collect', 'Received', 'Costs', 'Left after costs']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  }
  // No description under the title, and no second row of numbers.
  await expect(page.getByText("What's still to come in")).toHaveCount(0)
  await expect(page.getByText('Profit on sales', { exact: true })).toHaveCount(0)

  const waiting = page.getByRole('region', { name: /Waiting for you/ })
  await expect(waiting.getByRole('link', { name: /Refund for return from #1234/ })).toHaveAttribute(
    'href',
    '/approve/00000000-0000-4000-8000-000000000001',
  )

  // To collect: a card per payer, each opening its orders.
  await expect(tabs.getByRole('link', { name: /^To collect/ })).toHaveAttribute('aria-current', 'page')
  const cards = page.getByRole('list', { name: 'To collect' }).getByRole('listitem')
  await expect(cards.first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('money-wide.png') })
  await cards.first().getByRole('button').click()
  await expect(page.getByRole('dialog')).toContainText(/\d+ orders?/)
  await page.keyboard.press('Escape')

  // A number opens its tab.
  await page.getByRole('button', { name: /^Received/ }).click()
  await expect(page).toHaveURL(/tab=received/)
  await expect(
    page.getByRole('list', { name: 'Received' }).or(page.getByText('Nothing came in this period.')),
  ).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('money-received.png') })

  await tabs.getByRole('link', { name: /^Costs/ }).click()
  await expect(page).toHaveURL(/tab=costs/)
  await expect(page.getByRole('button', { name: 'Add expense' })).toBeVisible()

  // One quiet period menu in the header.
  await page.getByRole('button', { name: 'Period' }).click()
  await page.getByRole('menuitemradio', { name: 'Last month' }).click()
  await expect(page).toHaveURL(/period=last-month/)
  await expect(page.getByRole('button', { name: 'Period' })).toHaveText('Last month')

  // Phones: the numbers scroll sideways and the tabs stay in one row.
  await page.goto('/money')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(tabs.getByRole('link', { name: /^To collect/ })).toBeVisible()
  await expect(cards.first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('money-phone.png'), fullPage: true })
})
