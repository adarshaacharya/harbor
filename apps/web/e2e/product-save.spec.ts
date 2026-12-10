import type { ProductItem } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

const one = async (page: Page, id: string) =>
  ((await page.request.get('/api/products').then((r) => r.json())) as ProductItem[]).find((p) => p.id === id)

/**
 * The product page has one way to save (Shopify's save bar): the name and a variant's price wait for the one Save,
 * go in one request, and come back with one Undo. Discard puts an edit back. The product is made for the test and
 * deleted after.
 */
test('a name and a variant price are saved together with the one Save', async ({ page }) => {
  const run = Date.now().toString().slice(-6)
  const made = (await page.request
    .post('/api/products', {
      data: {
        name: `E2E one save ${run}`,
        currency: 'NPR',
        variants: [
          { label: 'Red / M', price: 1200, stock: 3 },
          { label: 'Blue / M', price: 1200, stock: 2 },
        ],
      },
    })
    .then((r) => r.json())) as ProductItem
  const red = made.variants.find((v) => v.label === 'Red / M')
  const blue = made.variants.find((v) => v.label === 'Blue / M')
  if (!red || !blue) throw new Error('The product was made without its variants')
  const renamed = `E2E one save ${run} renamed`
  try {
    await page.goto(`/products/${made.id}`)
    const save = page.getByRole('button', { name: 'Save changes' })
    const discard = page.getByRole('button', { name: 'Discard' })
    const price = page.getByLabel('Blue / M price')
    // Nothing changed: both buttons are there, waiting.
    await expect(page.getByText('All changes saved')).toBeVisible()
    await expect(save).toBeDisabled()
    await expect(discard).toBeDisabled()

    // Discard puts an edit back.
    await price.fill('999')
    await expect(page.getByText('You have unsaved changes')).toBeVisible()
    await discard.click()
    await expect(price).toHaveValue('1200')
    await expect(save).toBeDisabled()

    // Typing saves nothing by itself.
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/api/products') && r.method() !== 'GET') writes.push(`${r.method()} ${r.url()}`)
    })
    await page.getByLabel('Name', { exact: true }).fill(renamed)
    await price.fill('1350')
    await price.blur()
    await expect(page.getByText('You have unsaved changes')).toBeVisible()
    expect(writes).toEqual([])
    await page.screenshot({ path: test.info().outputPath('unsaved.png') })

    const saving = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(made.id))
    await save.click()
    const response = await saving
    expect(response.ok()).toBe(true)
    // One request with only what changed: no other variant, no stock.
    expect(response.request().postDataJSON()).toEqual({ name: renamed, variants: [{ id: blue.id, price: 1350 }] })
    expect(writes).toHaveLength(1)
    await expect(page.getByText('All changes saved')).toBeVisible()
    await expect(save).toBeDisabled()
    await expect(page.getByRole('heading', { name: renamed })).toBeVisible()

    const saved = await one(page, made.id)
    expect(saved?.name).toBe(renamed)
    expect(saved?.variants.find((v) => v.id === blue.id)).toMatchObject({ price: 1350, stock: 2 })
    expect(saved?.variants.find((v) => v.id === red.id)).toMatchObject({ price: 1200, stock: 3 })
    await page.screenshot({ path: test.info().outputPath('saved.png') })
    // Below the variants: what the AI sells it with, then its history, with the Save bar still at the bottom.
    await page.getByRole('combobox', { name: 'Supplier' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('saved-lower.png') })

    // One save, one Undo: both come back.
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect
      .poll(async () => {
        const back = await one(page, made.id)
        return [back?.name, back?.variants.find((v) => v.id === blue.id)?.price]
      })
      .toEqual([made.name, 1200])
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(made.name)
  } finally {
    await page.request.delete(`/api/products/${made.id}`)
  }
})
