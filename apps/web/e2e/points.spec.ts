import { expect, test } from '@playwright/test'

/**
 * Points (Manifest's Reward Point Finder): the owner turns them on in Settings › Discount codes, one point per amount
 * spent and what each is worth. Put back as it was after.
 */
test('the owner turns on points: one per amount spent, each worth an amount off', async ({ page }) => {
  const before = (await page.request.get('/api/discounts/points').then((r) => r.json())) as { card: unknown }
  try {
    await page.request.put('/api/discounts/points', { data: { card: null } })
    await page.goto('/settings/discounts')
    const points = page.getByRole('region', { name: 'Points' })
    await points.getByRole('switch', { name: 'Points on' }).click()
    await points.getByLabel('Spent per point').fill('100')
    await points.getByLabel('Worth of a point').fill('0.5')
    await expect(points.getByText('Using points waits for you on Today.')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('points.png') })
    await points.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Points are on')).toBeVisible()
    const saved = (await page.request.get('/api/discounts/points').then((r) => r.json())) as { card: unknown }
    expect(saved.card).toEqual({ per: 100, worth: 0.5 })
  } finally {
    await page.request.put('/api/discounts/points', { data: { card: before.card } })
  }
})
