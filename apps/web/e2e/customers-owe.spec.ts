import { expect, test } from '@playwright/test'

/**
 * Customers who owe (Khatabook's khata, OkCredit's one-tap reminder): an order sold on credit with a day that has
 * passed shows under Money → Customers owe as late; picking customers asks the AI to remind them; in the chat, the
 * customer panel's Remind drafts the reminder into the composer; Statement gives the customer a page of what they
 * owe. The AI is answered by the test (no model calls). The order is cancelled after.
 */
test('customers who owe: list, remind, draft, statement', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && (p.variants[0]?.stock ?? 0) >= 1)
    ?.variants[0]
  if (!variant) throw new Error('The sample data needs a product in stock')
  // A customer with a chat: the first one in the inbox.
  const chats = (await page.request.get('/api/conversations?status=all').then((r) => r.json())) as {
    id: string
    aiEnabled: boolean
    contact: { id: string }
  }[]
  const chat = chats.find((c) => c.aiEnabled)
  if (!chat) throw new Error('The sample data needs a chat')
  const order = (await page.request
    .post('/api/orders', {
      data: {
        contactId: chat.contact.id,
        conversationId: chat.id,
        items: [{ variantId: variant.id, quantity: 1 }],
        confirm: true,
      },
    })
    .then((r) => r.json())) as { id: string; number: number }
  try {
    // Sold on credit: the day passed yesterday.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    expect((await page.request.put(`/api/orders/${order.id}/pay-by`, { data: { payBy: yesterday } })).ok()).toBe(true)

    // Home: one line for everyone late to pay (past the top few, under "N more").
    await page.goto('/')
    const late = page.getByText(/customers? (is|are) late to pay/)
    const more = page.getByRole('button', { name: /^\d+ more$/ })
    await expect(late.or(more).first()).toBeVisible()
    if (await more.isVisible()) await more.click()
    await expect(late).toBeVisible()

    // Money → Customers owe: they're late.
    let reminded: string[] = []
    await page.route('**/api/money/remind', async (route) => {
      reminded = (route.request().postDataJSON() as { contactIds: string[] }).contactIds
      await route.fulfill({ json: { reminded: ['Test customer'], skipped: [] } })
    })
    await page.goto('/money?tab=owe')
    await expect(page.getByRole('button', { name: /^Late/ }).first()).toBeVisible()
    const list = page.getByRole('list', { name: 'Customers who owe' })
    const row = list.getByRole('listitem').filter({ hasText: `#${order.number}` })
    await expect(row).toContainText(/Late \d+ days?/)
    await page.screenshot({ path: test.info().outputPath('customers-owe.png') })

    // Pick them and remind: the AI is asked to remind exactly them.
    await row.getByRole('checkbox').click()
    await expect(page.getByText('1 picked')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('customers-owe-picked.png') })
    await page.getByRole('button', { name: 'Remind 1' }).click()
    await expect(page.getByText('Reminding Test customer')).toBeVisible()
    expect(reminded).toEqual([chat.contact.id])

    // In the chat: Remind drafts into the composer for the team to send.
    await page.route('**/api/conversations/*/suggest?ask=remind', (route) =>
      route.fulfill({ json: { text: `A reminder: order #${order.number} is still due. Thank you!` } }),
    )
    await page.goto(`/inbox/${chat.id}`)
    const owes = page.getByRole('region', { name: 'Owes' })
    await expect(owes).toContainText('late')
    await expect(owes.getByRole('list', { name: 'Ledger' })).toContainText(`#${order.number}`)
    await owes.getByRole('button', { name: 'Remind' }).click()
    await expect(page.getByRole('textbox').filter({ hasText: `order #${order.number} is still due` })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('remind-draft.png') })

    // Money they paid: recorded, then "Tell them" drafts a receipt (OkCredit) for the team to send.
    await page.route('**/api/conversations/*/suggest?ask=receipt', (route) =>
      route.fulfill({ json: { text: 'Thank you! We got NPR 100. The rest is still due.' } }),
    )
    await owes.getByRole('button', { name: 'Record payment' }).click()
    await owes.getByLabel('Amount received').fill('100')
    await owes.getByRole('button', { name: 'Record', exact: true }).click()
    await page.getByRole('button', { name: 'Tell them' }).click()
    await expect(page.getByRole('textbox').filter({ hasText: 'We got NPR 100' })).toBeVisible()

    // Statement: a link the customer can open, with what they owe.
    await owes.getByRole('button', { name: 'Statement' }).click()
    await expect(page.getByText('Statement link copied')).toBeVisible()
    const { url } = (await page.request
      .get(`/api/contacts/${chat.contact.id}/statement-link`)
      .then((r) => r.json())) as { url: string }
    await page.goto(new URL(url).pathname)
    await expect(page.getByText(/you owe/i)).toBeVisible()
    await expect(page.getByText(`#${order.number}`).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('statement.png'), fullPage: true })

    // The pay-by picker's quick picks.
    await page.goto(`/orders?order=${order.number}`)
    await page.getByRole('button', { name: /^Was due/ }).click()
    await page
      .getByRole('group', { name: 'Quick picks' })
      .getByRole('button', { name: /In 7 days/ })
      .click()
    await expect(page.getByRole('button', { name: /^Pay by \d+ \w{3}$/ })).toBeVisible()
  } finally {
    await page.request.post(`/api/orders/${order.id}/cancel`, { data: {} })
  }
})
