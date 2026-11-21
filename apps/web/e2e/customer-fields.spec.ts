import { expect, test } from '@playwright/test'

/**
 * The shop adds its own customer field with choices; it shows on every customer, the team picks a value from the
 * choices, and deleting the field clears it again. On the sample data; the field is removed at the end.
 */
test('a customer field the shop adds shows on customers and can be filled', async ({ page }) => {
  await page.goto('/settings/customer-fields')
  await page.getByRole('button', { name: 'New field' }).click()
  await page.getByLabel('Name').fill('Skin type')
  await page.getByLabel('What to look for').fill('What skin they say they have')
  await page.getByLabel('Choices').fill('dry, oily, normal')
  await page.getByRole('button', { name: 'Add field' }).click()
  await expect(page.getByText('What skin they say they have · dry, oily, normal')).toBeVisible()

  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Priya Rai/ })
    .first()
    .click()
  await expect(page.getByRole('region', { name: 'Conversation' })).toBeVisible()
  // The details side panel, opened if it's folded away.
  const show = page.getByRole('button', { name: 'Show details' })
  if (await show.isVisible()) await show.click()
  const details = page.getByRole('complementary', { name: 'Details' })
  await details.getByRole('button', { name: 'Edit customer' }).click()
  await details.getByRole('combobox', { name: 'Skin type' }).click()
  await page.getByRole('option', { name: 'oily' }).click()
  await details.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Customer saved')).toBeVisible()
  await expect(details.getByRole('definition').filter({ hasText: /^oily$/ })).toBeVisible()

  await page.goto('/settings/customer-fields')
  await expect(page.getByText('1 customer')).toBeVisible()
  await page.getByRole('button', { name: 'Actions for Skin type' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('No fields yet')).toBeVisible()
})

/**
 * A private field: the team keeps it on the customer (marked with a lock), and there's nothing to tell the AI about
 * it. That the AI never reads it is checked in the database: its values sit in a column the AI's role can't read.
 */
test('a private customer field is kept by the team, marked as private', async ({ page }) => {
  await page.goto('/settings/customer-fields')
  await page.getByRole('button', { name: 'New field' }).click()
  await page.getByLabel('Name').fill('ID number')
  await page.getByRole('switch', { name: 'Private' }).click()
  await expect(page.getByLabel('What to look for')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add field' }).click()
  const row = page.getByRole('listitem').filter({ hasText: 'ID number' })
  await expect(row.getByLabel('Private')).toBeVisible()

  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Priya Rai/ })
    .first()
    .click()
  const show = page.getByRole('button', { name: 'Show details' })
  if (await show.isVisible()) await show.click()
  const details = page.getByRole('complementary', { name: 'Details' })
  await details.getByRole('button', { name: 'Edit customer' }).click()
  await details.getByRole('textbox', { name: 'ID number' }).fill('12-34-56789')
  await details.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Customer saved')).toBeVisible()
  const value = details.getByRole('definition').filter({ hasText: /^12-34-56789$/ })
  await expect(value).toBeVisible()
  await expect(details.getByLabel('Private')).toBeVisible()
  await details.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('private-field.png') })

  await page.goto('/settings/customer-fields')
  await expect(row).toContainText('1 customer')
  await page.getByRole('button', { name: 'Actions for ID number' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('No fields yet')).toBeVisible()
})
