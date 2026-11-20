import { expect, test } from '@playwright/test'

/**
 * Any chat can become a test from its ⋯ menu: what a good reply would do, typed here, so no AI writes it. The test
 * is removed again at the end.
 */
test('a chat can be kept as a test from its menu', async ({ page }) => {
  const expectation = `Says the parcel goes out tomorrow (${Date.now()})`
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Ram Thapa/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Keep as test' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'A good reply would' }).fill(expectation)
  await page.screenshot({ path: test.info().outputPath('keep-as-test.png') })
  await dialog.getByRole('button', { name: 'Keep' }).click()
  await expect(page.getByText('Kept as a test')).toBeVisible()

  const tests = (await (await page.request.get('/api/learning/tests')).json()) as { id: string; expect: string }[]
  const kept = tests.find((t) => t.expect === expectation)
  expect(kept).toBeDefined()
  await page.request.delete(`/api/learning/tests/${kept?.id}`)
})
