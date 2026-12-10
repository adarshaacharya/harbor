import { expect, test } from '@playwright/test'
import { addDays, format } from 'date-fns'

type Target = { id: string; name: string; done: number; goal: number; state: string }

/**
 * Targets (Salesforce's Marketing Goals): the owner sets a number by a date; progress is counted from orders placed
 * since, with where it should be by today. The target and the order are removed after.
 */
test('a sales target counts orders placed since it was set', async ({ page }) => {
  const name = `E2E target ${Date.now().toString().slice(-5)}`
  await page.goto('/reports?view=targets')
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
    await page.goto(`/reports?view=targets&target=${target?.id}`)
    const detail = page.getByRole('region', { name })
    await expect(detail.getByRole('meter', { name: `${name} progress` })).toBeVisible()
    await expect(detail.getByText(/Expected by today/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('targets.png') })
  } finally {
    await page.request.post(`/api/orders/${orderId}/cancel`, { data: {} })
    if (target) await page.request.delete(`/api/targets/${target.id}`)
  }
})

/** The agent's plan toward a target: drafted on request (mocked here, so no AI runs), shown as parts and steps. */
test('a target shows the plan the agent drafted', async ({ page }) => {
  const name = `E2E plan ${Date.now().toString().slice(-5)}`
  const made = (await page.request
    .post('/api/targets', {
      data: { name, measure: 'sales', goal: 300000, endsOn: format(addDays(new Date(), 10), 'yyyy-MM-dd') },
    })
    .then((r) => r.json())) as Target & Record<string, unknown>
  const plan = {
    madeAt: new Date().toISOString(),
    parts: [
      {
        title: 'Past buyers come back',
        share: 180000,
        why: '180 customers bought before and can get broadcasts.',
        steps: [{ kind: 'broadcast', what: 'Dashain sarees to past saree buyers, with DASHAIN10' }],
      },
      {
        title: 'New buyers from Instagram',
        share: 120000,
        why: 'The red set is the best seller and in stock.',
        steps: [{ kind: 'post', what: 'A Reel of the red set' }],
      },
    ],
  }
  let planned = false
  await page.route('**/api/targets', async (route) => {
    const res = await route.fetch()
    const list = (await res.json()) as (Target & { plan: unknown })[]
    await route.fulfill({ json: list.map((t) => (t.id === made.id && planned ? { ...t, plan } : t)) })
  })
  await page.route(`**/api/targets/${made.id}/plan`, (route) => {
    planned = true
    return route.fulfill({ json: { ...made, plan } })
  })
  try {
    await page.goto(`/reports?view=targets&target=${made.id}`)
    await page.getByRole('button', { name: 'Draft a plan' }).click()
    const section = page.getByRole('region', { name: 'Plan' })
    await expect(section.getByText('1 · Past buyers come back')).toBeVisible()
    await expect(section.getByText('A Reel of the red set')).toBeVisible()
    await expect(section.getByText(/A draft: nothing goes out from here/)).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('target-plan.png') })
    // A step goes to the assistant as a message the owner reads and sends.
    await section.getByRole('link', { name: 'Start' }).first().click()
    await expect(page.getByRole('textbox').first()).toHaveValue(
      `Draft a broadcast for my target "${name}" (Past buyers come back): Dashain sarees to past saree buyers, with DASHAIN10`,
    )
  } finally {
    await page.request.delete(`/api/targets/${made.id}`)
  }
})
