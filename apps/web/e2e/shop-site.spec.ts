import type { ShopSiteRead } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * "Your website" at setup (Manifest's "try it on your store"): the owner pastes the shop's link; its useful pages
 * become the AI's knowledge and a Shopify store is pointed to Connectors. The read is mocked here (the real one
 * fetches the public site, and refuses private addresses); setup is opened in preview on the finished sample shop.
 */
test('setup reads the shop’s website and says what it kept', async ({ page }) => {
  const read: ShopSiteRead = {
    read: 12,
    kept: [
      { title: 'Delivery', url: 'https://kathmandukurta.com/pages/delivery' },
      { title: 'Returns and exchanges', url: 'https://kathmandukurta.com/pages/returns' },
    ],
    platform: 'shopify',
    name: 'Kathmandu Kurta',
  }
  let asked = ''
  await page.route('**/api/onboarding/site', (route) => {
    asked = (route.request().postDataJSON() as { url: string }).url
    return route.fulfill({ json: read })
  })
  await page.goto('/onboarding?step=shop&preview=true')
  await page.getByLabel('Your website').fill('kathmandukurta.com')
  await page.getByRole('button', { name: 'Read it' }).click()
  const found = page.getByRole('list', { name: 'What it found' })
  await expect(found.getByText('12 pages read, 2 kept for the AI')).toBeVisible()
  await expect(found.getByText('Returns and exchanges')).toBeVisible()
  await expect(found.getByText(/A Shopify store: connect it in Connectors/)).toBeVisible()
  expect(asked).toBe('kathmandukurta.com')
  await page.screenshot({ path: test.info().outputPath('shop-site.png') })
})
