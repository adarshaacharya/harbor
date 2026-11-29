import { expect, test } from '@playwright/test'

/**
 * The app's look: Geist everywhere, the one main action in dark ink (not coral), and dark mode with light ink. Each
 * main page is captured in light and dark as the record of how the app looks.
 */
const PAGES = ['/today', '/inbox', '/orders', '/products', '/customers', '/agents', '/settings/appearance']

test('the app uses the quiet look in light and dark', async ({ page }) => {
  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: 'Light', exact: true }).check({ force: true })
  await page.getByRole('radio', { name: 'Geist' }).check({ force: true })

  const look = () =>
    page.evaluate(() => {
      const probe = document.createElement('button')
      probe.className = 'bg-primary text-primary-foreground'
      document.body.append(probe)
      const { backgroundColor } = getComputedStyle(probe)
      probe.remove()
      // The colour comes back as oklch(); painting one pixel turns it into plain red, green and blue.
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) throw new Error('No canvas')
      ctx.fillStyle = backgroundColor
      ctx.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data
      return { font: getComputedStyle(document.body).fontFamily, primary: [r, g, b] }
    })

  const light = await look()
  expect(light.font).toContain('Geist')
  // Ink, a near-black with no colour cast: the coral of the old look had red far above blue.
  expect(Math.max(...light.primary)).toBeLessThan(40)

  for (const path of PAGES) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: test.info().outputPath(`light${path.replaceAll('/', '-')}.png`) })
  }

  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: 'Dark', exact: true }).check({ force: true })
  await expect(page.locator('html')).toHaveClass(/dark/)
  const dark = await look()
  expect(Math.min(...dark.primary)).toBeGreaterThan(220)

  for (const path of PAGES) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: test.info().outputPath(`dark${path.replaceAll('/', '-')}.png`) })
  }

  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: 'System', exact: true }).check({ force: true })
})
