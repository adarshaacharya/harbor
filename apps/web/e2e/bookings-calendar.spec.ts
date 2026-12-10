import { expect, type Page, test } from '@playwright/test'

/** A free time on the hour, two or more hours away, with room for the 45-minute sample service there and two hours later. */
async function freeTime(page: Page) {
  return page.locator('button[data-at]').evaluateAll((els) => {
    const free = new Set(els.map((e) => e.getAttribute('data-at')))
    const iso = (ms: number) => new Date(ms).toISOString()
    const fits = (ms: number) => free.has(iso(ms)) && free.has(iso(ms + 30 * 60_000))
    for (const t of free) {
      const at = new Date(t ?? '').getTime()
      const later = at + 2 * 3_600_000
      if (at > Date.now() + 2 * 3_600_000 && new Date(at).getMinutes() === 0 && fits(at) && fits(later))
        return { at: iso(at), later: iso(later) }
    }
    return null
  })
}

/** Drags a booking so its top edge lands in a half-hour cell (the calendar drops by the booking's top edge). */
async function drag(page: Page, from: string, to: string) {
  const block = page.locator(`button[data-starts="${from}"]`)
  const target = page.locator(`button[data-at="${to}"]`)
  await target.scrollIntoViewIfNeeded()
  const a = await block.boundingBox()
  const b = await target.boundingBox()
  if (!a || !b) throw new Error('booking or target not on screen')
  const x = a.x + a.width / 2
  await page.mouse.move(x, a.y + 6)
  await page.mouse.down()
  await page.mouse.move(x, a.y + 20, { steps: 3 })
  await page.mouse.move(b.x + b.width / 2, b.y + 8, { steps: 12 })
  await page.mouse.up()
}

/**
 * The bookings calendar on the sample data: switch between a day, a list and the week (remembered on reload); click a
 * free time and Book opens with that time picked; drag the new booking two hours later, saying no once (Esc) and yes
 * once; then cancel it, so the shop's bookings are as they were. A screenshot of each step is the record.
 */
test('views switch, a free time opens Book on it, and a booking drags to a new time', async ({ page }) => {
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.goto('/bookings')

  // Day: the week's days to pick from, one column of hours.
  await page.getByRole('button', { name: 'Day', exact: true }).click()
  await expect(page.getByRole('button', { name: /^\w+day \d+ \w{3}/, pressed: true })).toBeVisible()
  await shot('day')
  // List: upcoming bookings by day, or what to do when there are none.
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expect(
    page
      .getByRole('button', { name: /Mina Lama|Bikash Karki/ })
      .first()
      .or(page.getByText('Nothing booked in these two weeks.')),
  ).toBeVisible()
  await shot('list')
  // Week, and it stays the view after a reload.
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('button[data-at]').first()).toBeAttached()

  let free = await freeTime(page)
  if (!free) {
    await page.getByRole('button', { name: 'Next week' }).click()
    await expect(page.locator('button[data-at]').first()).toBeAttached()
    free = await freeTime(page)
  }
  if (!free) throw new Error('no free time this week or next')
  await shot('week')

  // Click the free time: Book opens with it picked.
  await page.locator(`button[data-at="${free.at}"]`).click()
  const dialog = page.getByRole('dialog')
  const service = dialog.getByRole('combobox', { name: 'Service' })
  if (!(await service.textContent())?.includes('Saree draping')) {
    await service.click()
    await page.getByRole('option', { name: /Saree draping/ }).click()
  }
  await expect(dialog.getByRole('button', { pressed: true })).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Customer' }).fill('Mina')
  await dialog.getByRole('button', { name: 'Mina Lama' }).click()
  await shot('book-prefilled')
  await dialog.getByRole('button', { name: 'Book', exact: true }).click()
  await expect(page.getByText('Booked', { exact: true })).toBeVisible()
  const booked = page.locator(`button[data-starts="${free.at}"]`)
  await expect(booked).toBeVisible()

  // Drag it two hours later and say no: it stays.
  await drag(page, free.at, free.later)
  const ask = page.getByRole('alertdialog')
  await expect(ask).toContainText('Move Mina Lama to')
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  await expect(booked).toBeVisible()

  // Again, and say yes: it moves.
  await drag(page, free.at, free.later)
  await shot('move-ask')
  await ask.getByRole('button', { name: 'Move' }).click()
  await expect(page.getByText(/^Moved to /)).toBeVisible()
  const moved = page.locator(`button[data-starts="${free.later}"]`)
  await expect(moved).toBeVisible()
  await shot('moved')

  // Open it: the customer's page is a click away. Cancel it, so the sample bookings are as they were.
  await moved.click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('link', { name: 'Customer' })).toHaveAttribute(
    'href',
    /\/customers\?segment=all&customer=/,
  )
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  await shot('sheet')
  await sheet.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible()
})
