import type { AgentsKnows, ProductsSummary } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

/**
 * One idea, one number: on Products the Low stock and Out of stock cards count products, the same as their tabs and the
 * rows each tab lists, and "For sale" is the number Agents › Knowledge shows. On the sample data; nothing is changed.
 * Other tests may add or remove products meanwhile, so each page is checked against a fresh count, retried.
 */
test('product counts agree across the stat cards, tabs, table and Knowledge', async ({ page }) => {
  const summary = async () => (await page.request.get('/api/products/summary').then((r) => r.json())) as ProductsSummary
  const label = (n: number) => n.toLocaleString('en')
  const quick = { timeout: 2_000 }

  await expect(async () => {
    const sum = await summary()
    const knows = (await page.request.get('/api/agents/knows').then((r) => r.json())) as AgentsKnows
    expect(knows.products.forSale).toBe(sum.forSale)
    expect(knows.products.total).toBe(sum.products)
  }).toPass()

  const stat = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) })
  const tab = (name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
  await expect(async () => {
    await page.goto('/products')
    const sum = await summary()
    await expect(page.getByText('For sale', { exact: true })).toBeVisible(quick)
    await expect(page.getByText(`${label(sum.products - sum.forSale)} hidden from the AI`)).toBeVisible(quick)
    await expect(tab('All products')).toContainText(label(sum.products), quick)
    await expect(footer(page, sum.products)).toBeVisible(quick)
    for (const [name, count] of [
      ['Low stock', sum.lowProducts],
      ['Out of stock', sum.outProducts],
    ] as const) {
      await expect(stat(name).getByText(label(count), { exact: true })).toBeVisible(quick)
      if (count) await expect(tab(name)).toContainText(label(count), quick)
      await stat(name).click()
      await expect(tab(name)).toHaveAttribute('aria-selected', 'true', quick)
      if (count) await expect(footer(page, count)).toBeVisible(quick)
    }
  }).toPass({ timeout: 30_000 })
  await page.screenshot({ path: test.info().outputPath('product-counts.png') })

  const knowsSection = page.getByRole('region', { name: 'What the AI knows' })
  await expect(async () => {
    await page.goto('/agents?tab=knowledge')
    const sum = await summary()
    await expect(knowsSection.getByText('Products for sale', { exact: true })).toBeVisible(quick)
    await expect(knowsSection.getByText(label(sum.forSale), { exact: true }).first()).toBeVisible(quick)
  }).toPass({ timeout: 30_000 })
})

/** The table footer's row count: "4 products", or "1–50 of 51 products" when paged. */
const footer = (page: Page, n: number) =>
  page.getByText(new RegExp(`(^| of )${n.toLocaleString('en')} products?$`)).first()
