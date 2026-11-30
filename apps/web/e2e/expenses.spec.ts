import { expect, test } from '@playwright/test'

/**
 * Expenses on the Money page (Lifetimely's): the owner adds what they spent, it shows under Expenses and comes off
 * what's left after costs. Removed at the end.
 */
test('an expense is added and comes off what is left', async ({ page }) => {
  // Its own name each run, so one a failed run left behind isn't matched.
  const what = `Packaging (test ${Date.now().toString().slice(-6)})`
  const before = await page.request.get('/api/money?period=this-month').then((r) => r.json())
  await page.goto('/money?tab=expenses')
  await page.getByRole('button', { name: 'Add expense' }).click()
  await page.getByLabel('What for').fill(what)
  await page.getByLabel('Amount').fill('1234')
  await page.getByLabel('Note').fill('Boxes and tape')
  await page.getByRole('dialog').getByRole('button', { name: 'Add expense' }).click()
  const row = page.getByRole('listitem').filter({ hasText: what }).filter({ hasText: 'Boxes and tape' })
  await expect(row).toContainText('1,234')
  const after = await page.request.get('/api/money?period=this-month').then((r) => r.json())
  expect(after.totals.expenses).toBe(before.totals.expenses + 1234)
  expect(after.totals.left).toBe(before.totals.left - 1234)
  await expect(page.getByText('Left after costs')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('expenses.png') })
  await row.getByRole('button', { name: `Remove ${what}` }).click()
  await expect(row).toHaveCount(0)
})
