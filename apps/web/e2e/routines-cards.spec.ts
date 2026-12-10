import { expect, test } from '@playwright/test'

/**
 * Routines look like the Agents page: "Your routines" and "Prebuilt" as one quiet switch, and each routine a card
 * with what it does, when it runs, how its last run went, and its on/off switch. Prebuilt ones are the same cards
 * with Add. Read-only: nothing is added or switched.
 */
test('routines are cards, with prebuilt ones beside them', async ({ page }) => {
  await page.goto('/routines')
  const views = page.getByRole('navigation', { name: 'Your routines or prebuilt' })
  await expect(views.getByRole('button', { name: /Your routines/ })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('button', { name: 'New routine' })).toBeVisible()

  const yours = page.getByRole('list', { name: 'Your routines' })
  const card = yours.getByRole('listitem').first()
  await expect(card).toBeVisible()
  // Each card: a name that opens it, a schedule in words, and an on/off switch in its footer.
  await expect(card.getByRole('switch')).toBeVisible()
  await expect(card).toContainText(/Every|At|Once|hour/i)
  await page.screenshot({ path: test.info().outputPath('routines-desktop.png'), fullPage: true })

  await views.getByRole('button', { name: /Prebuilt/ }).click()
  await expect(page).toHaveURL(/tab=templates/)
  const prebuilt = page.getByRole('list', { name: 'Prebuilt routines' })
  await expect(prebuilt.getByRole('listitem').first()).toBeVisible()
  await expect(prebuilt.getByRole('button', { name: /^(Add|Remove) / }).first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('prebuilt-desktop.png'), fullPage: true })

  // Adding opens what it does first, with Add and Adjust first.
  const add = prebuilt.getByRole('button', { name: /^Add / }).first()
  if (await add.count()) {
    await add.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Adjust first' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
  }

  // A card opens its routine and its runs.
  await views.getByRole('button', { name: /Your routines/ }).click()
  const name = (await card.getByRole('button').first().textContent()) ?? ''
  await card.getByRole('button').first().click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Run history' })).toBeVisible()
})

test('on a phone, the cards stack in one column', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/routines')
  const cards = page.getByRole('list', { name: 'Your routines' }).getByRole('listitem')
  await expect(cards.first()).toBeVisible()
  const [a, b] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()])
  if (a && b) expect(b.y).toBeGreaterThan(a.y + a.height - 1)
  // No sideways scroll.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: test.info().outputPath('routines-phone.png'), fullPage: true })
  await page.getByRole('button', { name: /Prebuilt/ }).click()
  await expect(page.getByRole('list', { name: 'Prebuilt routines' }).getByRole('listitem').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('prebuilt-phone.png'), fullPage: true })
})
