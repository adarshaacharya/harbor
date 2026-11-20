import { expect, test } from '@playwright/test'

/**
 * Bookings on the sample data (a 45-minute service and two bookings this week, one the AI moved): the week shows
 * them, and a teammate books a customer at one of the open times. The sample data is reset before each run.
 */
test('the week shows bookings, and a customer can be booked at an open time', async ({ page }) => {
  await page.goto('/bookings')
  await expect(page.getByRole('button', { name: /Bikash Karki/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('week.png'), fullPage: true })

  await page.getByRole('button', { name: 'Book', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: /Saree draping/ }).click()
  await dialog.getByRole('textbox', { name: 'Customer' }).fill('Mina')
  await dialog.getByRole('button', { name: 'Mina Lama' }).click()
  await dialog
    .getByRole('button', { name: /^\d\d:\d\d$/ })
    .first()
    .click()
  await page.screenshot({ path: test.info().outputPath('book.png') })
  await dialog.getByRole('button', { name: 'Book', exact: true }).click()
  await expect(page.getByText('Booked', { exact: true })).toBeVisible()
})
