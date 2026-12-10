import { test } from '@playwright/test'
test('probe order filter urls', async ({ page }) => {
  const from = Date.parse('2026-11-01T00:00:00Z'), to = Date.parse('2026-12-07T23:59:59Z')
  for (const q of [`status=all&payment=unpaid&placed=${from},${to}`, `status=all&payment=unpaid&placed=2026-11-01,2026-12-07`]) {
    await page.goto(`/orders?${q}`)
    await page.waitForTimeout(2500)
    const toolbar = await page.locator('main').innerText()
    console.log('URL', page.url().replace(/^.*orders/, ''))
    console.log(toolbar.split('\n').filter((l) => /Payment|Placed|Unpaid|orders ·|Nov|Dec|filter/i.test(l)).slice(0, 12).join(' | '))
    await page.screenshot({ path: `/private/tmp/claude-501/s/995146778697/scratchpad/probe-${q.includes('2026-') ? 'iso' : 'ms'}.png` })
  }
})
