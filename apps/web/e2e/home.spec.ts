import { expect, test } from '@playwright/test'

/**
 * Home end to end on the sample data (apps/server/scripts/ai-day-demo.ts): an owner lands on it, everything waiting
 * for a person is one ranked list with one button each (money first), three numbers and the highlights show, the full
 * log and a routine run open from there, and a decision from Home reaches the server. Approving is answered by the
 * test, so nothing real is refunded. Same-kind asks folded into one row: home-grouped.spec.ts.
 */

test('an owner lands on Home, with money first and the day in numbers', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/home$/)
  const needs = page.getByRole('region', { name: /Needs you/ })
  const items = needs.getByRole('listitem')
  await expect(items.first()).toContainText('Refund NPR 2,450')
  await expect(items.first().getByRole('button', { name: /Refund NPR 2,450/ })).toBeVisible()
  // At most six rows show; the rest wait behind "N more".
  expect(await needs.getByRole('list').first().locator(':scope > li').count()).toBeLessThanOrEqual(6)
  // Three numbers, each opening the page with the detail.
  const short = page.getByRole('region', { name: 'In short' })
  for (const label of ['Sold', 'AI solved', 'Paid in'])
    await expect(short.getByRole('link', { name: label })).toBeVisible()
  await expect(short.getByText('AI cost')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('home.png'), fullPage: true })
})

test('approving from Home decides the ask and the list refreshes', async ({ page }) => {
  let decided = ''
  await page.route('**/api/approvals/*/approve', (route) => {
    decided = route.request().url()
    return route.fulfill({ json: { ok: true, done: 'Refunded through the store' } })
  })
  await page.goto('/home')
  const first = page
    .getByRole('region', { name: /Needs you/ })
    .getByRole('listitem')
    .first()
  await first.getByRole('button', { name: /Refund NPR 2,450/ }).click()
  await expect(page.getByText('Refunded through the store')).toBeVisible()
  expect(decided).toMatch(/\/api\/approvals\/[0-9a-f-]+\/approve$/)
})

test('the inbox calls chats the AI handed over "Handed over"; only Home says Needs you', async ({ page }) => {
  await page.goto('/inbox')
  await expect(page.getByRole('tab', { name: /Handed over/ }).first()).toBeVisible()
})

test('Home shows what customers wanted: unmet demand with its reasons, and what they talked about', async ({
  page,
}) => {
  await page.goto('/home')
  const customers = page.getByRole('region', { name: /Customers/ })
  await expect(customers).toContainText(/\d+\s*asked to buy/)
  // Why the rest didn't get a link waits behind a click.
  await expect(customers.getByText('Asked for 20% off three sets; discounts need the team.')).toBeHidden()
  await customers.getByRole('button', { name: /^Why \d+ didn’t$/ }).click()
  await expect(customers.getByText('Asked for 20% off three sets; discounts need the team.')).toBeVisible()
  // Asked for, not stocked (Palisade's missed searches), most asked first.
  await expect(customers.getByRole('list', { name: 'Not stocked' }).getByRole('listitem').first()).toContainText(
    'red silk saree3×',
  )
  await expect(customers.getByRole('list', { name: 'Talked about' })).toContainText('Delivery outside the valley')
  // The top two only; the rest, with their quotes, are in Review.
  await expect(customers.getByRole('link', { name: 'See all' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('home-insights.png'), fullPage: true })
})

test('a test that broke shows on Home, and tests can rerun after edits', async ({ page }) => {
  let saved: unknown
  await page.route('**/api/learning/tests/after-edits', (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON()
      return route.fulfill({ json: { on: true, costUsd: 0.03 } })
    }
    return route.fulfill({ json: { on: false, costUsd: 0.03 } })
  })
  await page.goto('/home')
  const needs = page.getByRole('region', { name: /Needs you/ })
  await needs.getByRole('listitem').first().waitFor()
  const more = needs.getByRole('button', { name: /\d+ more/ })
  if (await more.count()) await more.click()
  // Checks on the AI fold into one row that opens Review; it unfolds to each one.
  const checks = needs.getByRole('button', { name: /\d+ to check/ })
  if (await checks.count()) await checks.click()
  const broken = needs.getByRole('listitem').filter({ hasText: 'A test broke: Delivery to Pokhara' }).last()
  await expect(broken).toBeVisible()
  await broken.getByRole('button', { name: 'See test' }).click()
  await expect(page).toHaveURL(/\/agents\/sales\?tab=memory/)
  await page.getByText('Run after price, product or skill edits · about US$0.03 a run').click()
  await expect.poll(() => saved).toEqual({ on: true })
})

test('Always allow lets an often-approved action run on its own', async ({ page }) => {
  let sent: unknown
  await page.route('**/api/approvals/*/approve', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true, done: 'Booked', ruleId: crypto.randomUUID() } })
  })
  await page.goto('/home?days=1')
  const needs = page.getByRole('region', { name: /Needs you/ })
  const more = needs.getByRole('button', { name: /\d+ more/ })
  if (await more.count()) await more.click()
  const card = needs.getByRole('listitem').filter({ hasText: 'Book Pathao for 3 Kathmandu orders' })
  await card.getByRole('button', { name: 'Always allow' }).click()
  await expect(page.getByText('Done. It won’t ask for 30 days')).toBeVisible()
  expect(sent).toEqual({ allow: { scope: 'agent', days: 30 } })
})

test('highlights open the full log, which filters by kind, and a routine run opens with where it stopped', async ({
  page,
}) => {
  await page.goto('/home?days=1')
  const highlights = page.getByRole('region', { name: 'Highlights' })
  // Order steps and payments stay on their own pages; highlights are what stood out.
  await expect(highlights.getByRole('listitem').filter({ hasText: 'new order' })).toHaveCount(0)
  await highlights.getByRole('button', { name: 'See all' }).click()
  const timeline = page.getByRole('region', { name: 'Everything' })
  await timeline.getByRole('tab', { name: /^Money/ }).click()
  await expect(timeline.getByRole('listitem').first()).toContainText(/paid for order #/)
  await expect(timeline.getByRole('listitem').filter({ hasText: 'new order' })).toHaveCount(0)

  await timeline.getByRole('tab', { name: /^Routines/ }).click()
  await timeline.getByRole('button', { name: /Restock check \(sample\)/ }).click()
  const panel = page.getByRole('complementary')
  await expect(panel.getByRole('list', { name: 'Steps' })).toContainText('Mustard kurta, size M: 2 left')
  await expect(panel.getByText('Stopped here')).toBeVisible()
  await expect(panel.getByText('Didn’t send it: the supplier’s WhatsApp number isn’t saved.')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(panel.getByRole('link', { name: 'Open the run' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('run.png') })
})
