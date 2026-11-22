import { expect, test } from '@playwright/test'
import { addDays, format } from 'date-fns'

type Target = { id: string; name: string; done: number; goal: number; state: string }

/**
 * Targets (Salesforce's Marketing Goals): the owner sets a number by a date; progress is counted from orders placed
 * since, with where it should be by today. The target and the order are removed after.
 */
test('a sales target counts orders placed since it was set', async ({ page }) => {
  const name = `E2E target ${Date.now().toString().slice(-5)}`
  await page.goto('/targets')
  await page.getByRole('button', { name: 'New target' }).click()
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Target', { exact: true }).fill('1000000')
  await page.getByLabel('By').fill(format(addDays(new Date(), 10), 'yyyy-MM-dd'))
  await page.getByRole('button', { name: 'Set target' }).click()
  await expect(page.getByText(`Target set: ${name}`)).toBeVisible()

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
  const variant = products.find((p) => p.active && !p.synced && !p.durationMinutes && p.variants[0]!.stock >= 1)
    ?.variants[0]
  if (!priya || !variant) throw new Error('The sample data needs Priya Rai and a product in stock')
  const mine = async () =>
    ((await page.request.get('/api/targets').then((r) => r.json())) as Target[]).find((t) => t.name === name)
  const target = await mine()
  expect(target?.done).toBe(0)
  const { id: orderId, total } = (await page.request
    .post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 1 }],
        confirm: false,
      },
    })
    .then((r) => r.json())) as { id: string; total: number }
  try {
    expect((await mine())?.done).toBe(total)
    await page.goto(`/targets?id=${target?.id}`)
    const detail = page.getByRole('region', { name })
    await expect(detail.getByRole('meter', { name: `${name} progress` })).toBeVisible()
    await expect(detail.getByText(/Expected by today/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('targets.png') })
  } finally {
    await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    if (target) await page.request.delete(`/api/targets/${target.id}`)
  }
})
