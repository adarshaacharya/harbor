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

/**
 * The same reviews on the public shop page (Judge.me's stars): the product's card shows its average and count, and
 * its page lists what customers said with their first name only. Reviews the owner hid stay off.
 */
test('reviews show as stars on the public shop page', async ({ page }) => {
  const before = (await page.request.get('/api/workspace').then((r) => r.json())) as {
    slug: string
    shopPage: Record<string, unknown> & { hidden: string[] }
  }
  const products = (await page.request.get('/api/products').then((r) => r.json())) as { id: string; name: string }[]
  let reviewed: { id: string; name: string } | undefined
  for (const p of products) {
    const r = await page.request.get(`/api/products/${p.id}/reviews`).then((x) => x.json())
    if (r.count >= 2) {
      reviewed = p
      break
    }
  }
  if (!reviewed) throw new Error('No product with the sample reviews')
  try {
    await page.request.patch('/api/workspace', {
      data: {
        shopPage: {
          ...before.shopPage,
          enabled: true,
          hidden: before.shopPage.hidden.filter((h) => h !== reviewed.id),
        },
      },
    })
    await page.goto(`/s/${before.slug}`)
    const card = page.locator('a.card', { hasText: reviewed.name })
    await expect(card.getByLabel(/out of 5 stars from \d+ reviews/)).toBeVisible()

    await card.click()
    const said = page.getByRole('region', { name: 'Reviews' })
    await expect(said.getByText('Beautiful colour, fits perfectly. Will order again!')).toBeVisible()
    // First name only: no surname in public.
    await expect(said).not.toContainText('Gurung')
    const markup = await page.locator('script[type="application/ld+json"]').textContent()
    expect(markup).toContain('"AggregateRating"')
    await page.screenshot({ path: test.info().outputPath('shop-page-reviews.png'), fullPage: true })
  } finally {
    await page.request.patch('/api/workspace', { data: { shopPage: before.shopPage } })
  }
})
