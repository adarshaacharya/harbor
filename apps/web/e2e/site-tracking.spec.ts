import type { AiResults } from '@harbor/shared'
import { expect, test } from '@playwright/test'

const API = 'http://localhost:3100'

/**
 * The website chat counts visits and sales for "chatted vs didn't" (Manifest's case studies). On a Shopify store it
 * puts its visitor id on the cart (so the order is linked) and notes a cart with something in it; WooCommerce's
 * "order received" page reports its order and key. Everything is mocked: the shop page, the store's cart and the
 * widget's API. Reports › AI results then shows the website panel (its numbers mocked too).
 */
test('the website chat counts visits, tags a Shopify cart and reports a WooCommerce order', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = []
  await page.route(`${API}/api/widget/wk_test/**`, async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/config'))
      return route.fulfill({
        json: { name: 'Shop', greeting: 'Hi!', color: '#8a1c3c', suggestions: [], countVisits: true },
      })
    if (url.pathname.endsWith('/session')) return route.fulfill({ json: { token: 'v-1234.sig' } })
    if (url.pathname.endsWith('/visit') || url.pathname.endsWith('/purchase')) {
      calls.push({ path: url.pathname.split('/').pop() ?? '', body: route.request().postDataJSON() })
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ headers: { 'X-Chat-Mode': 'ai' }, json: [] })
  })
  const cartUpdates: unknown[] = []
  await page.route(`${API}/cart.js`, (route) => route.fulfill({ json: { item_count: 2, attributes: {} } }))
  await page.route(`${API}/cart/update.js`, (route) => {
    cartUpdates.push(route.request().postDataJSON())
    return route.fulfill({ json: {} })
  })
  const shopPage = (shopify: boolean) =>
    `<!doctype html><html><body><h1>A shop</h1>${shopify ? '<script>window.Shopify = {}</script>' : ''}<script src="${API}/widget.js" data-key="wk_test"></script></body></html>`
  await page.route(`${API}/e2e-shop`, (route) => route.fulfill({ contentType: 'text/html', body: shopPage(true) }))
  await page.goto(`${API}/e2e-shop`)
  await expect.poll(() => cartUpdates).toEqual([{ attributes: { _harbor_visitor: 'v-1234' } }])
  await expect.poll(() => calls.find((c) => c.path === 'visit')?.body).toEqual({ cart: true })

  await page.route(`${API}/checkout/order-received/4812/**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: shopPage(false) }),
  )
  await page.goto(`${API}/checkout/order-received/4812/?key=wc_order_AbC123`)
  await expect
    .poll(() => calls.find((c) => c.path === 'purchase')?.body)
    .toEqual({ source: 'woocommerce', order: '4812', key: 'wc_order_AbC123' })

  // The owner's view: chatted vs didn't, from these counts.
  const results = (await page.request.get('/api/reports/ai').then((r) => r.json())) as AiResults
  await page.route('**/api/reports/ai', (route) =>
    route.fulfill({
      json: {
        ...results,
        website: { visitors: 1000, chatted: 120, boughtChatted: 8, boughtNot: 19, cartChatted: 14, cartNot: 31 },
      } satisfies AiResults,
    }),
  )
  await page.goto('/reports?view=ai')
  const panel = page.getByRole('region', { name: 'Website: chatted with the AI vs didn’t' })
  await expect(panel.getByText('1,000 visitors in 30 days, 120 chatted')).toBeVisible()
  await expect(panel.getByText('7%').first()).toBeVisible()
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('chatted-vs-didnt.png') })
})
