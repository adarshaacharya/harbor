import { expect, type Page, test } from '@playwright/test'

/**
 * The report charts draw in both themes, and hovering a day shows its numbers. Screenshots of each page in light and
 * dark are kept for a look by eye.
 */

const PAGES: { path: string; chart: string | RegExp; open?: string }[] = [
  { path: '/reports', chart: 'Sales per day' },
  { path: '/settings/ai-usage', chart: /AI spend per day/ },
  { path: '/agents/sales', chart: /last 14 days/, open: 'Activity' },
  { path: '/review?tab=results', chart: 'Solved alone' },
  { path: '/posts?tab=insights', chart: /Likes per day/ },
]

async function hoverMiddle(page: Page, chart: ReturnType<Page['getByRole']>) {
  const box = await chart.boundingBox()
  if (!box) throw new Error('The chart has no size')
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5)
}

for (const colorScheme of ['light', 'dark'] as const) {
  for (const { path, chart, open } of PAGES) {
    test(`${path} charts draw and show a day's numbers (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme })
      await page.goto(path)
      if (open) {
        await page.getByRole('button', { name: open, exact: true }).click()
        await page.waitForTimeout(400) // the side panel slides in
      }
      const surface = page.getByLabel(chart).first()
      await expect(surface).toBeVisible()
      // The theme reaches the chart: its bars are painted in theme colours, not left black.
      const fills = await surface.evaluate((el) => {
        const host = el.closest('.ts-chart-host') ?? el
        return [...host.querySelectorAll('path, rect')]
          .map((shape) => getComputedStyle(shape).fill)
          .filter((fill) => fill && fill !== 'none' && fill !== 'rgb(0, 0, 0)')
      })
      expect(fills.length).toBeGreaterThan(0)

      await hoverMiddle(page, surface)
      await page.waitForTimeout(150)
      await page.screenshot({
        path: test.info().outputPath(`${path.replace(/\W+/g, '_')}-${colorScheme}.png`),
        fullPage: true,
      })
    })
  }
}
