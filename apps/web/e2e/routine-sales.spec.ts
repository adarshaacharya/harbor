import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

const root = new URL('../../..', import.meta.url).pathname
const seed = (...args: string[]) =>
  JSON.parse(
    execFileSync('npx', ['tsx', `--env-file=${root}.env`, 'scripts/e2e-routine-sale.ts', ...args], {
      cwd: `${root}apps/server`,
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .pop() ?? '{}',
  ) as { goalId?: string }

type Stats = { soldOrders: number; sold: number; paid: number }

/**
 * What a routine sold (Klaviyo's flow revenue): orders a customer placed within a week of a routine's message count
 * toward it, counted in SQL from orders. A follow-up that messaged Priya an hour ago is seeded; her new order then
 * shows on the routine's page, and cancelling it takes it off again.
 */
test('a routine counts the orders placed after its messages', async ({ page }) => {
  const routines = (await page.request.get('/api/routines').then((r) => r.json())) as {
    id: string
    name: string
    followUp: unknown
  }[]
  const routine = routines.find((r) => r.followUp)
  const priya = (
    await page.request
      .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
      .then((r) => r.json())
  ).items[0] as { id: string } | undefined
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    active: boolean
    synced: boolean
    durationMinutes: number | null
    variants: { id: string; stock: number; price: number }[]
  }[]
  const variant = products
    .filter((p) => p.active && !p.synced && !p.durationMinutes)
    .flatMap((p) => p.variants)
    .find((v) => v.stock >= 1)
  if (!routine || !priya || !variant) throw new Error('The sample data needs a follow-up routine, Priya Rai and stock')

  const stats = async () =>
    (await page.request.get(`/api/goals/stats?routine=${routine.id}`).then((r) => r.json())) as Stats
  const before = await stats()
  const { goalId } = seed('seed', routine.id, priya.id)
  let orderId = ''
  try {
    const placed = await page.request.post('/api/orders', {
      data: {
        contactId: priya.id,
        conversationId: null,
        items: [{ variantId: variant.id, quantity: 1 }],
        confirm: false,
      },
    })
    expect(placed.ok()).toBe(true)
    orderId = ((await placed.json()) as { id: string }).id
    const after = await stats()
    expect(after.soldOrders).toBe(before.soldOrders + 1)
    expect(after.sold).toBeCloseTo(before.sold + variant.price, 2)

    if (!after.paid) {
      await page.goto(`/routines/${routine.id}`)
      await expect(page.getByText('Sold after messages')).toBeVisible()
      await expect(page.getByText(/\d+ orders? within a week, last 30 days/)).toBeVisible()
      await page.screenshot({ path: test.info().outputPath('routine-sales.png') })
    }

    await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    expect((await stats()).soldOrders).toBe(before.soldOrders)
  } finally {
    if (orderId) await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    if (goalId) seed('clean', goalId)
  }
})
