import { execFileSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

// Visits from bots and link previews aren't counted, and Playwright's own user agent says "Headless".
test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' })

const root = new URL('../../..', import.meta.url).pathname
/** The save-sale-page tool as an approved card runs it (no model): checks, then makes the page. */
const saveSalePage = (input: object) =>
  JSON.parse(
    execFileSync('npx', ['tsx', `--env-file=${root}.env`, 'checks/sale-page.ts', JSON.stringify(input)], {
      cwd: `${root}packages/ai`,
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .pop() ?? '{}',
  ) as { ok?: boolean; error?: string; done?: string; card?: { title: string } }

/**
 * Sale pages (Shopify's, Manus's landing pages): the Operations agent makes one with chosen products, a discount code
 * and an end date, for a broadcast, post or ad to point at. The page shows the code and a way to order each product
 * by chat; Settings›Links lists it, Reports›Links counts its visits, and the owner removes it in Settings.
 */
test('a sale page shows its products and code, counts visits, and can be removed', async ({ page }) => {
  const products = (await page.request.get('/api/products').then((r) => r.json())) as {
    name: string
    active: boolean
    variants: { stock: number }[]
  }[]
  const shown = products.filter((p) => p.active && p.variants.some((v) => v.stock > 0)).slice(0, 2)
  if (shown.length < 2) throw new Error('The sample data needs two products in stock')
  const code = await page.request.post('/api/discounts', {
    data: {
      code: 'E2ESALE15',
      kind: 'percent',
      value: 15,
      minOrder: 0,
      maxUses: null,
      perCustomer: 1,
      contactId: null,
      endsAt: null,
      enabled: true,
      note: 'E2E sale page',
    },
  })
  expect(code.ok()).toBe(true)
  const codeId = ((await code.json()) as { id: string }).id
  const title = `E2E Sale ${Date.now().toString().slice(-5)}`
  try {
    // A made-up code or a date gone by goes back to the agent, not to the owner.
    expect(saveSalePage({ title, products: [shown[0]!.name], code: 'NOSUCHCODE' }).error).toContain('no discount code')
    expect(saveSalePage({ title, products: [shown[0]!.name], endsOn: '2020-01-01' }).error).toBe('That date has passed')

    const made = saveSalePage({
      title,
      intro: 'Two days only.',
      products: shown.map((p) => p.name),
      code: 'e2esale15',
      endsOn: '2099-12-31',
    })
    expect(made.card?.title).toBe(`Make a ${title} page?`)
    expect(made.ok).toBe(true)
    const path = new URL(made.done!.split(': ')[1]!).pathname

    await page.goto(path)
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await expect(page.getByText('Code E2ESALE15')).toBeVisible()
    await expect(page.getByText('Until December 31')).toBeVisible()
    for (const p of shown) await expect(page.locator('.item', { hasText: p.name })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('sale-page.png'), fullPage: true })

    await page.goto('/reports')
    await expect(page.getByRole('row', { name: new RegExp(title) })).toContainText('1')
    await page.goto('/settings/links')
    const row = page.getByRole('region', { name: 'Sale pages' }).getByRole('listitem').filter({ hasText: title })
    await expect(row).toContainText('Code E2ESALE15')
    await page.screenshot({ path: test.info().outputPath('sale-pages-settings.png') })
    await row.getByRole('button', { name: `Remove ${title}` }).click()
    await expect(page.getByText('Sale page removed')).toBeVisible()
    expect((await page.request.get(path)).status()).toBe(404)
  } finally {
    await page.request.delete(`/api/discounts/${codeId}`)
    const left = (await page.request.get('/api/sale-pages').then((r) => r.json())) as { id: string; title: string }[]
    for (const s of left.filter((s) => s.title === title)) await page.request.delete(`/api/sale-pages/${s.id}`)
  }
})
