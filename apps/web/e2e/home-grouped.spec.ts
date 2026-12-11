import { expect, type Page, test } from '@playwright/test'

/**
 * Same-kind asks on Home fold into one row (sample data: six "Confirm order #109x for Sita Rai"): the row says how
 * many and their total, opens to each one with its own button, and "Confirm all" waits five seconds with Undo before
 * each order is confirmed on its own. Confirming is answered by the test, so no real order changes. Screenshots at
 * desktop and phone width are kept in the run's output as the record.
 */

async function answerConfirms(page: Page) {
  const confirmed: string[] = []
  await page.route('**/api/orders/*/confirm', (route) => {
    confirmed.push(route.request().url())
    return route.fulfill({ json: {} })
  })
  return confirmed
}

for (const [label, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 375, height: 812 }],
] as const) {
  test(`same-kind asks are one row with Confirm all and Undo (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const confirmed = await answerConfirms(page)
    await page.goto('/home')
    const needs = page.getByRole('region', { name: /Needs you/ })

    // One row for all the order confirmations, none of them listed on their own.
    const group = needs.getByRole('button', { name: /^Confirm \d+ orders/ })
    await expect(group).toHaveCount(1)
    const count = Number((await group.textContent())?.match(/\d+/)?.[0])
    expect(count).toBeGreaterThanOrEqual(2)
    await expect(needs.getByRole('link', { name: /^Confirm order #/ })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath(`home-${label}.png`), fullPage: true })

    // It opens to each order, each with its own button.
    await group.click()
    await expect(group).toHaveAttribute('aria-expanded', 'true')
    await expect(needs.getByRole('link', { name: /^Confirm order #/ })).toHaveCount(count)
    await expect(needs.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(count)
    await page.screenshot({ path: test.info().outputPath(`group-open-${label}.png`), fullPage: true })
    await group.click()

    // Undo inside the five seconds: nothing reaches the server.
    await needs.getByRole('button', { name: 'Confirm all' }).click()
    const status = page.getByRole('status').filter({ hasText: 'Nothing done yet.' })
    await expect(status).toContainText(`${count} orders approved`)
    await page.screenshot({ path: test.info().outputPath(`countdown-${label}.png`) })
    await status.getByRole('button', { name: 'Undo' }).click()
    await expect(status).toBeHidden()
    await page.waitForTimeout(5500)
    expect(confirmed).toHaveLength(0)

    // Confirm all again and let the five seconds run out: each order is confirmed on its own.
    await needs.getByRole('button', { name: 'Confirm all' }).click()
    await expect(page.getByText(`${count} orders done`)).toBeVisible({ timeout: 10_000 })
    expect(confirmed).toHaveLength(count)
  })
}
