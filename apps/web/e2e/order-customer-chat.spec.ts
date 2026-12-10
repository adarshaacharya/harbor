import type { ConversationListItem, OrderView, ProductItem } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * An order, its customer and their chat link to each other: from the order the customer's name opens their page,
 * "Open chat" there opens the chat, and the name in the chat's panel leads back. Two cash-on-delivery orders placed
 * together point at each other. The product and orders are removed after.
 */
test('order, customer and chat open each other', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const product = (await page.request
    .post('/api/products', {
      data: { name: `E2E links ${run}`, currency: 'NPR', variants: [{ label: 'Default', price: 900, stock: 5 }] },
    })
    .then((r) => r.json())) as ProductItem
  // Any named customer with a chat.
  const chats = (await page.request
    .get('/api/conversations?status=all')
    .then((r) => r.json())) as ConversationListItem[]
  const chat = chats.find((c) => c.contact.name)
  if (!chat?.contact.name) throw new Error('The sample data needs a chat with a named customer')
  const who = chat.contact
  const name = who.name as string

  const made: OrderView[] = []
  try {
    // A chat holds one order waiting at a time: the first is taken by hand, the second from the chat.
    for (const conversationId of [null, chat.id]) {
      const placed = await page.request.post('/api/orders', {
        data: {
          contactId: who.id,
          conversationId,
          items: [{ variantId: product.variants[0]?.id, quantity: 1 }],
          address: 'Link street 1',
          city: 'Kathmandu',
          paymentMethod: 'Cash on delivery',
          confirm: false,
        },
      })
      expect(placed.ok(), await placed.text()).toBe(true)
      made.push((await placed.json()) as OrderView)
    }
    const [first, second] = made as [OrderView, OrderView]

    // The other open order from them opens from this one's checks.
    await page.goto(`/orders?status=all&order=${second.number}`)
    const panel = page.getByRole('dialog')
    await expect(panel.getByRole('heading', { name: `#${second.number}`, exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Close panel' })).toBeVisible()
    await expect(panel.getByRole('link', { name: 'Open chat' })).toHaveAttribute('href', `/inbox/${chat.id}`)
    await expect(panel.getByRole('link', { name: new RegExp(`#${first.number}|other open orders`) })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('order.png') })

    // Order → customer.
    await panel.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/customers\\?.*customer=${who.id}`))
    const sheet = page.getByRole('dialog').filter({ hasText: 'Gets broadcasts' })
    await expect(sheet.getByRole('heading', { name, exact: true })).toBeVisible()
    await expect(sheet.getByRole('link', { name: 'View order' }).first()).toBeAttached()
    await page.screenshot({ path: test.info().outputPath('customer.png') })

    // Customer → chat.
    await sheet.getByRole('link', { name: 'Open chat' }).click()
    await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]{36}/)
    await page.screenshot({ path: test.info().outputPath('chat.png') })

    // Chat → customer, from the name in the details panel.
    await page.getByRole('link', { name, exact: true }).first().click()
    await expect(page).toHaveURL(new RegExp(`/customers\\?.*customer=${who.id}`))
  } finally {
    for (const o of made) await page.request.post(`/api/orders/${o.id}/cancel`, { data: {} })
    await page.request.delete(`/api/products/${product.id}`)
  }
})
