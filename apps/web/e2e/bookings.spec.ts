import { expect, test } from '@playwright/test'

/**
 * Bookings on the sample data (a 45-minute service and two bookings this week, one the AI moved): the week shows
 * them, and a teammate books a customer at one of the open times. The sample data is reset before each run.
 */
test('the week shows bookings, and a customer can be booked at an open time', async ({ page }) => {
  await page.goto('/bookings')
  // The sample bookings are tomorrow and the day after, which can fall in next week's view.
  const bikash = page.getByRole('button', { name: /Bikash Karki/ })
  // Wait for the week to load: a sample booking, or the empty week.
  await page
    .getByRole('button', { name: /Mina Lama|Bikash Karki/ })
    .first()
    .or(page.getByText('Nothing booked this week.'))
    .waitFor()
  if ((await bikash.count()) === 0) await page.getByRole('button', { name: 'Next week' }).click()
  await expect(bikash).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('week.png'), fullPage: true })

  await page.getByRole('button', { name: 'Book', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Service' }).click()
  await page.getByRole('option', { name: /Saree draping/ }).click()
  await dialog.getByRole('textbox', { name: 'Customer' }).fill('Mina')
  await dialog.getByRole('button', { name: 'Mina Lama' }).click()
  // Open times read "3 PM" or "15:00", the way the device writes times.
  await dialog
    .getByRole('button', { name: /^(\d{1,2}(:\d\d)? [AP]M|\d\d:\d\d)$/ })
    .first()
    .click()
  await page.screenshot({ path: test.info().outputPath('book.png') })
  await dialog.getByRole('button', { name: 'Book', exact: true }).click()
  await expect(page.getByText('Booked', { exact: true })).toBeVisible()
})
