import { expect, test } from '@playwright/test'

/**
 * Desktop navigation in three groups. Wide screens get names, group headings and grey counts; narrower desktops keep
 * the icon rail. The owner's assistant isn't a page in the menu: Ask in the top bar opens it.
 */
test('the sidebar groups pages, and narrows to a rail', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/orders')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await expect(nav.getByText('AI', { exact: true })).toBeVisible()
  await expect(nav.getByText('Grow', { exact: true })).toBeVisible()
  await expect(nav.getByRole('link', { name: /^Orders/ })).toHaveAttribute('aria-current', 'page')
  await expect(nav.getByRole('link', { name: /^Assistant/ })).toHaveCount(0)
  expect((await nav.boundingBox())?.width).toBeGreaterThan(200)
  await page.screenshot({ path: test.info().outputPath('wide.png') })

  await nav.getByRole('link', { name: /^Agents/ }).click()
  await expect(page).toHaveURL(/\/agents/)

  await page.setViewportSize({ width: 1100, height: 800 })
  await expect(nav.getByText('Grow', { exact: true })).toBeHidden()
  expect((await nav.boundingBox())?.width).toBeLessThan(80)
  await page.screenshot({ path: test.info().outputPath('rail.png') })

  // Phones keep the assistant as a tab.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/orders')
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Assistant' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('phone.png') })
})
