import { expect, test } from '@playwright/test'

/**
 * Reviews customers gave in chat, on the sample data (a 5★ and a 2★ on the same product): the low one is on Today,
 * and both show on the product's page with their stars.
 */
test('a low review is on Today, and reviews show on the product', async ({ page }) => {
  await page.goto('/today')
  const needs = page.getByRole('region', { name: /Needs you/ })
  await needs.getByRole('listitem').first().waitFor()
  const more = needs.getByRole('button', { name: /\d+ more/ })
  if (await more.count()) await more.click()
  await expect(needs.getByText('Sita Gurung gave 2★')).toBeVisible()

  // The reviewed product: the one with both sample reviews.
  const products = (await page.request.get('/api/products').then((r) => r.json())) as { id: string }[]
  for (const p of products) {
    const r = await page.request.get(`/api/products/${p.id}/reviews`).then((x) => x.json())
    if (r.count >= 2) {
      await page.goto(`/products/${p.id}`)
      const section = page.getByRole('region', { name: 'Reviews' })
      await expect(section.getByText('Beautiful colour, fits perfectly. Will order again!')).toBeVisible()
      await expect(section.getByRole('img', { name: '2 out of 5' })).toBeVisible()
      await page.screenshot({ path: test.info().outputPath('reviews.png'), fullPage: true })
      return
    }
  }
  throw new Error('No product with the sample reviews')
})
