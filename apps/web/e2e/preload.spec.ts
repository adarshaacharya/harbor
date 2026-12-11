import { expect, type Page, test } from '@playwright/test'

/**
 * Hovering a menu link starts loading that page's data, and opening it then fetches nothing again: the hover loaded
 * exactly what the page asks for. Read-only.
 */
const pages = [
  { link: 'Orders', api: /\/api\/orders\/table\?/ },
  { link: 'Products', api: /\/api\/products\/table\?/ },
  { link: 'Customers', api: /\/api\/contacts\?/ },
  { link: 'Inbox', api: /\/api\/conversations(\?|$)/ },
  { link: 'Home', api: /\/api\/ai-day/ },
]

const countRequests = (page: Page, api: RegExp) => {
  const seen: string[] = []
  page.on('request', (r) => {
    if (api.test(r.url())) seen.push(r.url())
  })
  return seen
}

for (const { link, api } of pages) {
  test(`hovering ${link} loads its data before the click`, async ({ page }) => {
    // Start somewhere that loads none of it.
    await page.goto('/settings')
    await expect(page.getByRole('navigation').getByRole('link', { name: new RegExp(`^${link}\\b`) })).toBeVisible()
    await page.waitForLoadState('networkidle')
    const seen = countRequests(page, api)

    const menuLink = page.getByRole('navigation').getByRole('link', { name: new RegExp(`^${link}\\b`) })
    await menuLink.hover()
    await expect.poll(() => seen.length).toBe(1)

    await menuLink.click()
    await page.waitForLoadState('networkidle')
    expect(seen, 'opening the page fetched its data again').toHaveLength(1)
  })
}
