import { expect, test } from '@playwright/test'

/**
 * Links sent in chat, on the sample data (the AI sent a link in a sale, the customer opened it, then ordered): the
 * short link goes where the AI pointed without counting a bot as an open, and Reports credits the order to it.
 */
test('a short link goes on, and Reports shows what it sold', async ({ page }) => {
  // Playwright's own browser is headless, so this open isn't counted: only people are.
  const open = await page.request.get('http://localhost:3100/l/sample-maroon-kurta', { maxRedirects: 0 })
  expect(open.status()).toBe(302)
  expect(open.headers().location).toBe('https://example.com/maroon-kurta-set')
  expect((await page.request.get('http://localhost:3100/l/not-a-link', { maxRedirects: 0 })).status()).toBe(404)

  await page.goto('/reports')
  const links = page.getByRole('region', { name: 'Links' })
  const row = links.getByRole('row', { name: /example\.com\/maroon-kurta-set/ })
  await expect(row).toContainText('1/1')
  await expect(row.getByRole('cell').nth(2)).toHaveText('1')
  // Chats started from the shop's ads, on the sample data (Bikash tapped the Eid sale ad).
  const ads = page.getByRole('region', { name: 'From ads' })
  await expect(ads.getByRole('row', { name: /Eid sale: blue kurta set/ })).toBeVisible()
  await links.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('links.png'), fullPage: true })
})
