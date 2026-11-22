import { expect, test } from '@playwright/test'

/**
 * Price ideas (Palisade's repricing cards): a price a routine suggested waits on Products and changes nothing until
 * the owner applies it, which can be undone. The sample data has one for the saree draping service.
 */
test('a suggested price waits on Products until the owner applies it', async ({ page }) => {
  await page.goto('/products')
  const idea = page
    .getByRole('region', { name: 'Price ideas' })
    .getByRole('listitem')
    .filter({ hasText: 'Saree draping' })
  await expect(idea).toContainText('NPR 800 → NPR 900')
  await expect(idea).toContainText('Rival Drapes charges 950')
  await page.screenshot({ path: test.info().outputPath('price-ideas.png') })
  await idea.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByText(/now NPR 900/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Price ideas' })).toHaveCount(0)
  const price = async () =>
    (
      (await page.request.get('/api/products').then((r) => r.json())) as {
        name: string
        variants: { price: number }[]
      }[]
    ).find((p) => p.name.startsWith('Saree draping'))?.variants[0]?.price
  expect(await price()).toBe(900)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Undone')).toBeVisible()
  expect(await price()).toBe(800)
})
