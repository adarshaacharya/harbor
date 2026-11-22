import { expect, test } from '@playwright/test'

type Ask = { id: string; kind: string; summary: string }

/**
 * A stamp card (Kyte's): every Nth confirmed order puts a thank-you on Today for the owner to approve, once while
 * one is waiting. Declined here, so nothing is sent; orders are cancelled after.
 */
test('a full stamp card asks the owner for a thank-you, once', async ({ page }) => {
  await page.goto('/settings/discounts')
  const section = page.getByRole('region', { name: 'Stamp card' })
  await section.getByRole('switch', { name: 'Stamp card on' }).click()
  await section.getByLabel('Orders per thank-you').fill('2')
  await section.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Stamp card is on')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('stamp-card.png') })

  const priya = (
    (await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())) as { items: { id: string }[] }
  ).items[0]
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && p.variants[0]!.stock >= 3)
    ?.variants[0]
  if (!priya || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')
  const mine = (asks: Ask[]) => asks.filter((a) => a.kind === 'reward' && a.summary.startsWith('Priya Rai filled'))
  const orderIds: string[] = []
  try {
    for (let i = 0; i < 2; i++) {
      const placed = await page.request.post('/api/orders', {
        data: {
          contactId: priya.id,
          conversationId: null,
          items: [{ variantId: variant.id, quantity: 1 }],
          confirm: true,
        },
      })
      expect(placed.ok()).toBe(true)
      orderIds.push(((await placed.json()) as { id: string }).id)
    }
    const asks = mine((await page.request.get('/api/approvals').then((r) => r.json())) as Ask[])
    expect(asks).toHaveLength(1)
    expect(asks[0]!.summary).toContain('(2 orders)')
  } finally {
    for (const a of mine((await page.request.get('/api/approvals').then((r) => r.json())) as Ask[]))
      await page.request.post(`/api/approvals/${a.id}/reject`, { data: {} })
    for (const id of orderIds) await page.request.post(`/api/orders/${id}/cancel`, { data: {} })
    await page.request.put('/api/discounts/stamps', { data: { card: null } })
  }
})
