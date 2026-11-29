import { expect, test } from '@playwright/test'

/**
 * The shop's own colour: picked in Settings → Shop, it becomes the app's accent (the main buttons) in light and dark;
 * a colour too close to the red that means a problem is refused. Set back to ink at the end.
 */
test('the shop picks its own colour, and one too close to red is refused', async ({ page }) => {
  const primary = () =>
    page.evaluate(() => {
      const probe = document.createElement('button')
      probe.className = 'bg-primary'
      document.body.append(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) throw new Error('No canvas')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
    })

  await page.goto('/settings/shop')
  await page.getByRole('button', { name: 'Forest' }).click()
  await page.getByRole('button', { name: /^Save/ }).first().click()
  await expect(page.getByText('Shop settings saved')).toBeVisible()
  await expect.poll(primary).toEqual([0x1f, 0x6f, 0x5c])
  await page.goto('/agents')
  await page.screenshot({ path: test.info().outputPath('forest.png') })

  // Too red: refused by the server even when sent straight to it.
  const red = await page.request.patch('/api/workspace', { data: { brandColor: '#d4441f' } })
  expect(red.status()).toBe(400)

  await page.request.patch('/api/workspace', { data: { brandColor: null } })
  await page.goto('/agents')
  await expect.poll(primary).not.toEqual([0x1f, 0x6f, 0x5c])
})
