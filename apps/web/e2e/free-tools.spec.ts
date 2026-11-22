import { expect, test } from '@playwright/test'

/**
 * Free tools for any shop, no account (Yavendió's): a WhatsApp order link from a number and a message, and a caption
 * checker that flags a caption too long for Instagram.
 */
test('the free tools make a WhatsApp link and check a caption', async ({ browser }) => {
  // A visitor, not signed in.
  const page = await (await browser.newContext({ storageState: undefined })).newPage()
  await page.goto('http://localhost:5173/tools')
  await page.getByLabel('Your WhatsApp number, with country code').fill('+977 9812345678')
  await expect(page.getByRole('link', { name: /wa\.me\/9779812345678\?text=/ })).toBeVisible()
  await page.getByLabel('Caption', { exact: true }).fill('x'.repeat(2300))
  await expect(page.getByText('Instagram: 2300 / 2200')).toHaveClass(/over/)
  await page.screenshot({ path: test.info().outputPath('free-tools.png') })
})
