import { expect, test } from '@playwright/test'

/**
 * A "was" price (Shopify's compare-at price): set on an option in the product editor, it shows struck through on the
 * public shop page, and the Google feed lists the full price with the sale price beside it. Taken off sale at the end.
 */
test('a was price shows struck through on the shop page and in the Google feed', async ({ page }) => {
  const before = (await page.request.get('/api/workspace').then((r) => r.json())) as {
    slug: string
    shopPage: Record<string, unknown> & { hidden: string[] }
  }
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    id: string
    name: string
    active: boolean
    synced: boolean
    durationMinutes: number | null
    currency: string
    variants: { id: string; label: string; price: number }[]
  }[]
  const product = products.find((p) => p.active && !p.synced && !p.durationMinutes && p.variants.length === 1)
  const variant = product?.variants[0]
  if (!product || !variant) throw new Error('The sample data needs an own product with one option')
  const was = Math.round(variant.price * 1.25)
  const money = (n: number) => n.toLocaleString('en-US')
  try {
    await page.request.patch('/api/workspace', {
      data: {
        shopPage: { ...before.shopPage, enabled: true, hidden: before.shopPage.hidden.filter((h) => h !== product.id) },
      },
    })
    await page.goto(`/products/${product.id}`)
    const field = page.getByLabel(`${variant.label} was price`)
    // Not above the price: refused.
    await field.fill(String(variant.price))
    await field.blur()
    await expect(page.getByText('Put a price above the current one, or leave it empty')).toBeVisible()
    await field.fill(String(was))
    const saving = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(product.id))
    await page.getByRole('button', { name: 'Save changes' }).click()
    expect((await saving).ok()).toBe(true)
    await page.screenshot({ path: test.info().outputPath('was-price-editor.png') })

    await page.goto(`/s/${before.slug}`)
    const card = page.locator('a.card', { hasText: product.name })
    await expect(card.locator('s.was')).toContainText(money(was))
    await page.screenshot({ path: test.info().outputPath('was-price-shop-page.png'), fullPage: true })

    const feed = await page.request.get(`/s/${before.slug}/feed/google.tsv`).then((r) => r.text())
    const [head, ...rows] = feed.trim().split('\n')
    const cols = (head ?? '').split('\t')
    const row = rows.map((r) => r.split('\t')).find((r) => r[cols.indexOf('title')]?.startsWith(product.name))
    expect(row?.[cols.indexOf('price')]).toBe(`${was.toFixed(2)} ${product.currency}`)
    expect(row?.[cols.indexOf('sale_price')]).toBe(`${variant.price.toFixed(2)} ${product.currency}`)
  } finally {
    await page.request.patch(`/api/products/${product.id}/variants/${variant.id}`, { data: { compareAtPrice: null } })
    await page.request.patch('/api/workspace', { data: { shopPage: before.shopPage } })
  }
})
