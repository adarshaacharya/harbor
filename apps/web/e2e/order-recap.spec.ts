import type { OrderView } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * The order's history shows what the customer said yes to (the shop's recap) above their yes, as proof for a
 * dispute. The recap is added to a sample order's answer here, so no chat or AI runs.
 */
test('the customer’s yes shows with the recap it answered', async ({ page }) => {
  const list = (await page.request.get('/api/orders').then((r) => r.json())) as OrderView[]
  const order = list[0]
  if (!order) throw new Error('The sample data needs an order')
  const recap = '1× Red kurta (M)\nTotal: Rs 1,500, cash on delivery\nShall I place it?'
  await page.route(`**/api/orders?number=${order.number}`, async (route) => {
    const res = await route.fetch()
    const [o] = (await res.json()) as OrderView[]
    if (!o) return route.fulfill({ response: res })
    const at = o.createdAt
    return route.fulfill({
      json: [
        {
          ...o,
          history: [
            {
              id: 'e2e-placed',
              kind: 'placed',
              actorType: 'ai',
              actorName: null,
              detail: '1 item · Rs 1,500',
              quote: 'yes please',
              asked: recap,
              createdAt: at,
            },
          ],
        },
      ],
    })
  })
  await page.goto(`/orders?order=${order.number}`)
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'History' }) })
  await expect(history.getByText('confirmed in chat')).toBeVisible()
  await expect(history.getByText('Shall I place it?')).toBeVisible()
  await expect(history.getByText('yes please', { exact: true })).toBeVisible()
  await history.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('order-recap.png') })
})
