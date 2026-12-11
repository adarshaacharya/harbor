import { expect, test } from '@playwright/test'

/**
 * Keyboard shortcuts: "g then o" moves to Orders, j / k open the next and previous order beside the list and Esc
 * closes it, typing in the search box leaves j alone, ⌘K opens and closes search, and `?` lists every shortcut while
 * pausing the ones behind it. Changes nothing in the shop.
 */
test('the keyboard moves around the app', async ({ page }) => {
  const orderInUrl = () => new URL(page.url()).searchParams.get('order')
  // The panel shows the order the URL names, so the list knows which row is open before the next key.
  const panelFor = (number: string | null) =>
    expect(page.getByRole('dialog', { name: `Order #${number}` })).toBeVisible()

  await page.goto('/home')
  await expect(page.getByRole('main').or(page.locator('#content'))).toBeVisible()
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(page).toHaveURL(/\/orders/)

  await page.goto('/orders?status=all')
  await expect(page.getByRole('row').filter({ hasText: /#\d+/ }).first()).toBeVisible()

  // Typing j in the search box types it; no order opens.
  const search = page.getByPlaceholder(/Order #, customer/)
  await search.click()
  await page.keyboard.press('j')
  await expect(search).toHaveValue('j')
  expect(orderInUrl()).toBeNull()
  await search.fill('')
  await search.blur()

  // j opens the first order, j again the next, k goes back.
  await page.keyboard.press('j')
  await expect.poll(orderInUrl).not.toBeNull()
  const first = orderInUrl()
  await panelFor(first)
  await page.keyboard.press('j')
  await expect.poll(orderInUrl).not.toBe(first)
  await panelFor(orderInUrl())
  await page.keyboard.press('k')
  await expect.poll(orderInUrl).toBe(first)
  await panelFor(first)
  await page.screenshot({ path: test.info().outputPath('order-open-by-key.png') })

  // Esc closes the order.
  await page.keyboard.press('Escape')
  await expect.poll(orderInUrl).toBeNull()

  // ⌘K opens search; pressing it again closes it.
  await page.keyboard.press('ControlOrMeta+k')
  const searchBox = page.getByPlaceholder('Search orders, products, customers…')
  await expect(searchBox).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await expect(searchBox).toBeHidden()

  // ? lists the shortcuts; list keys behind it pause; ? again closes it.
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('Show or hide the menu')).toBeVisible()
  await expect(sheet.getByText('Customers')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('shortcuts-sheet.png') })
  await page.keyboard.press('j')
  expect(orderInUrl()).toBeNull()
  await page.keyboard.press('?')
  await expect(sheet).toBeHidden()
})
