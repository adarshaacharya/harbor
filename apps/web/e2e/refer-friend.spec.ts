import { expect, test } from '@playwright/test'

type Ask = { id: string; kind: string; summary: string; conversationId: string | null }

/**
 * Refer a friend (ReferralCandy's): the owner turns it on; a customer's own code gives a friend's first order the
 * offer; confirming that order asks the owner, on Today, to thank the customer. Declined here, so nothing is sent.
 */
test('a friend’s first order with a referral code asks the owner to thank the customer', async ({ page }) => {
  await page.goto('/settings/discounts')
  const section = page.getByRole('region', { name: 'Refer a friend' })
  await section.getByRole('switch', { name: 'Refer a friend on' }).click()
  await section.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Refer a friend is on')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('refer-friend.png') })

  const contacts = (await page.request
    .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
    .then((r) => r.json())) as { items: { id: string }[] }
  const priya = contacts.items[0]
  const run = Date.now().toString().slice(-6)
  const friendName = `E2E Referred Friend ${run}`
  const friend = (await page.request
    .post('/api/contacts', { data: { name: friendName, phone: `+977980${run}0` } })
    .then((r) => r.json())) as { id: string }
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number; price: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && p.variants[0]!.stock >= 2)
    ?.variants[0]
  if (!priya || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')

  const { code } = (await page.request
    .post('/api/discounts/referral/code', { data: { contactId: priya.id } })
    .then((r) => r.json())) as { code: string }
  expect(code).toMatch(/^PRIYA\d{4}$/)
  let orderId = ''
  try {
    // Priya can't use her own code.
    const own = await page.request.post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 1 }],
        confirm: false,
        discountCode: code,
      },
    })
    expect(await own.text()).toContain('own code')

    const placed = await page.request.post('/api/orders', {
      data: {
        contactId: friend.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 1 }],
        confirm: true,
        discountCode: code,
      },
    })
    expect(placed.ok()).toBe(true)
    orderId = ((await placed.json()) as { id: string }).id

    const asks = (await page.request.get('/api/approvals').then((r) => r.json())) as Ask[]
    const thank = asks.find((a) => a.kind === 'referral_reward' && a.summary.includes(friendName))
    expect(thank?.summary).toContain('Thank Priya Rai')
    if (thank) await page.request.post(`/api/approvals/${thank.id}/reject`, { data: {} })
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    const codes = (await page.request.get('/api/discounts').then((r) => r.json())) as { id: string; code: string }[]
    for (const c of codes.filter((c) => c.code === code)) await page.request.delete(`/api/discounts/${c.id}`)
    await page.request.put('/api/discounts/referral', { data: { offer: null } })
  }
})
