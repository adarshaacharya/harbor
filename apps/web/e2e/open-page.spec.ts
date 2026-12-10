import { pageLink } from '@harbor/shared/pages'
import { expect, type Page, test } from '@playwright/test'

/**
 * "Show me unpaid orders from last week": the Assistant's open-page answer shows as a card with Open, which lands on
 * Orders with its table filtered by payment and placed day, and the view survives a reload (a day filter in the
 * link used to break the page). The chat is mocked, so no AI is called; the link is built by the same pageLink the
 * tool uses.
 */

const chatId = '00000000-0000-4000-8000-000000e2e0b1'
const filters = { payment: ['unpaid' as const], placedFrom: '2026-11-30', placedTo: '2026-12-07' }
const link = pageLink('orders', filters)

const chat = {
  id: chatId,
  agentKey: 'assistant',
  messages: [
    { id: 'u-1', role: 'user', parts: [{ type: 'text', text: 'Show me unpaid orders from last week' }] },
    {
      id: 'a-1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-openPage',
          toolCallId: 'call-open',
          state: 'output-available',
          input: { page: 'orders', title: 'Unpaid orders from last week', orders: filters },
          output: { ok: true, opened: { title: 'Unpaid orders from last week', page: 'Orders', link } },
        },
        { type: 'text', text: 'Here are last week’s unpaid orders.' },
      ],
    },
  ],
}

async function mockChat(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/ai/assistant/chats',
    (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: [{ id: chatId, title: 'Unpaid orders', updatedAt: new Date().toISOString() }] })
        : route.fallback(),
  )
  await page.route(
    (url) => url.pathname === `/api/ai/assistant/chats/${chatId}`,
    (route) => route.fulfill({ json: chat }),
  )
  await page.route(
    (url) => url.pathname === `/api/ai/assistant/chats/${chatId}/stream`,
    (route) => route.fulfill({ status: 204 }),
  )
  await page.route(
    (url) => url.pathname === `/api/ai/assistant/chats/${chatId}/jobs`,
    (route) => route.fulfill({ json: [] }),
  )
}

test('an opened page shows as a card, and Open lands on the filtered view', async ({ page }) => {
  expect(link).toBe('/orders?status=all&payment=unpaid&placed=2026-11-30,2026-12-07')
  await mockChat(page)
  await page.goto(`/assistant/${chatId}`)

  const card = page.getByLabel('Unpaid orders from last week', { exact: true })
  await expect(card).toContainText('Orders')
  await page.screenshot({ path: test.info().outputPath('open-page-card.png') })
  await card.getByRole('button', { name: 'Open' }).click()

  await expect(page).toHaveURL(/\/orders\?status=all&payment=unpaid&placed=2026-11-30(,|%2C)2026-12-07/)
  await expect(page.getByText('Payment: Unpaid')).toBeVisible()
  await expect(page.getByText('Placed 30 Nov – 7 Dec')).toBeVisible()

  // The order list asks the server for that payment and those whole days only.
  const asked = page.waitForRequest((r) => r.url().includes('/api/orders/table?') && r.url().includes('placed'))
  await page.reload()
  const query = new URL((await asked).url()).searchParams.get('q') ?? ''
  const sent = JSON.parse(query) as { filters: { id: string; operator: string; value: string | string[] }[] }
  expect(sent.filters.find((f) => f.id === 'payment')?.value).toEqual(['unpaid'])
  const placed = sent.filters.find((f) => f.id === 'placed')
  expect(placed?.operator).toBe('isBetween')
  const [from, to] = [placed?.value ?? []].flat().map((v) => new Date(Number(v)))
  expect(from?.getDate()).toBe(30)
  expect(to?.getDate()).toBe(7)
  expect(to?.getHours()).toBe(23)

  await expect(page.getByText('This page hit a problem')).toHaveCount(0)
  await expect(page.getByText('Placed 30 Nov – 7 Dec')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('orders-filtered.png') })
})
