import { expect, test } from '@playwright/test'

/** A PDF a customer sent, on the sample data (Mina's bank slip): the chat shows what the AI read in it. */
test('a PDF in a chat shows what it says', async ({ page }) => {
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Mina Lama/ })
    .first()
    .click()
  const slip = page.getByRole('link', { name: /transfer-slip\.pdf/ })
  await expect(slip).toBeVisible()
  await expect(page.getByText('Bank transfer receipt from Nabil Bank')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('pdf-in-chat.png') })
})
