import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

// Bots and link previews aren't counted, and Playwright's own user agent says "Headless".
test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' })

/**
 * Link-in-bio (Linktree's): the shop's own links sit at the top of its public page, each open is counted before
 * going on, and Settings → Shop shows the count and a QR code for the page. Put back as it was at the end.
 */
test('a link on the shop page counts its opens', async ({ page }) => {
  const before = (await page.request.get('/api/workspace').then((r) => r.json())) as {
    slug: string
    shopPage: Record<string, unknown>
  }
  const link = { id: randomUUID(), label: 'Our TikTok', url: 'https://example.com/e2e-tiktok' }
  await page.route('https://example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'TikTok' }))
  try {
    const saved = await page.request.patch('/api/workspace', {
      data: { shopPage: { ...before.shopPage, enabled: true, links: [link] } },
    })
    expect(saved.ok()).toBe(true)

    await page.goto(`/s/${before.slug}`)
    await page.getByRole('navigation', { name: 'Links' }).getByRole('link', { name: 'Our TikTok' }).click()
    await expect(page).toHaveURL(link.url)

    await page.goto('/settings/shop')
    const links = page.getByRole('list', { name: 'Links on the page' })
    await expect(links).toContainText('Our TikTok')
    await expect(links).toContainText('1 open')
    await page.getByRole('button', { name: 'QR' }).click()
    await expect(page.getByRole('dialog').getByRole('img', { name: /QR code for/ })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('shop-page-links.png') })
  } finally {
    await page.request.patch('/api/workspace', { data: { shopPage: before.shopPage } })
  }
})
