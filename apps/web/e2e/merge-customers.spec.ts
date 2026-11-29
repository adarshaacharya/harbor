import { expect, test } from '@playwright/test'

/**
 * One person, one customer (Chatwoot's merge): two records with the same phone are found and merged. A phone neither
 * wrote from (typed in, not their WhatsApp number) could be someone else's, so the team says they're sure first; the
 * server refuses such a merge without it.
 */
test('two customers with the same phone are found and merged into one, after the team checks', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const phone = `+97798${run}11`
  const make = async (name: string, number: string) =>
    (
      (await page.request.post('/api/contacts', { data: { name, phone: number } }).then((r) => r.json())) as {
        id: string
      }
    ).id
  const keep = await make(`E2E Merge Keep ${run}`, phone)
  // Adding refuses a known phone, so the copy comes in with another number and is edited to it later.
  const other = await make(`E2E Merge Other ${run}`, `+97798${run}22`)
  const edited = await page.request.patch(`/api/contacts/${other}`, { data: { phone } })
  expect(edited.ok()).toBe(true)
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number }[]
  }[]
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && p.variants[0]!.stock >= 1)
    ?.variants[0]
  if (!variant) throw new Error('The sample data needs a product in stock')
  const { id: orderId } = (await page.request
    .post('/api/orders', {
      data: { contactId: other, conversationId: null, items: [{ variantId: variant.id, quantity: 1 }], confirm: false },
    })
    .then((r) => r.json())) as { id: string }
  try {
    await page.goto('/customers')
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Find duplicates' }).click()
    const row = page.getByRole('listitem').filter({ hasText: `E2E Merge Keep ${run}` })
    await expect(row.getByText(/Same phone · .* only typed it/)).toBeVisible()
    // Not proven by their own channels: the server won't merge without the team being sure.
    const refused = await page.request.post(`/api/contacts/${other}/merge`, { data: { into: keep } })
    expect(refused.status()).toBe(409)
    await row.getByRole('button', { name: 'Merge' }).click()
    await expect(row.getByRole('alert')).toContainText('Merge only if you know it’s one person')
    await page.screenshot({ path: test.info().outputPath('duplicates.png') })
    await row.getByRole('button', { name: 'Merge anyway' }).click()
    await expect(page.getByText('Merged', { exact: true })).toBeVisible()

    const gone = await page.request.get(`/api/contacts/${other}`)
    expect(gone.status()).toBe(404)
    const orders = (await page.request.get(`/api/orders?contactId=${keep}`).then((r) => r.json())) as { id: string }[]
    expect(orders.map((o) => o.id)).toContain(orderId)
    // Merging into itself is refused.
    const self = await page.request.post(`/api/contacts/${keep}/merge`, { data: { into: keep, sure: true } })
    expect(self.status()).toBe(400)
  } finally {
    await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
  }
})
