import { expect, test } from '@playwright/test'

/**
 * Home end to end on the sample data (apps/server/scripts/ai-day-demo.ts): an owner lands on it, everything waiting
 * for a person is one ranked list with one button each (money first), the day's numbers and timeline show, a routine
 * run opens beside it, and a decision from Home reaches the server. Approving is answered by the test, so nothing
 * real is refunded.
 */

test('an owner lands on Home, with money first and the day in numbers', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/home$/)
  const needs = page.getByRole('region', { name: /Needs you/ })
  const items = needs.getByRole('listitem')
  await expect(items.first()).toContainText('Money')
  await expect(items.first()).toContainText('Refund NPR 2,450')
  await expect(items.first().getByRole('button', { name: /Refund NPR 2,450/ })).toBeVisible()
  // At most five show; the rest wait behind "N more".
  expect(await items.count()).toBeLessThanOrEqual(5)
  for (const label of ['Sold', 'Chats solved', 'Paid in', 'AI cost'])
    await expect(page.getByRole('term').filter({ hasText: label })).toBeVisible()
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

test('group approve waits five seconds, Undo stops it, and then each one runs on its own', async ({ page }) => {
  const confirmed: string[] = []
  await page.route('**/api/orders/*/confirm', (route) => {
    confirmed.push(route.request().url())
    return route.fulfill({ json: {} })
  })
  await page.goto('/home')
  await page.getByRole('button', { name: /^\d+ orders$/ }).click()
  const group = page.getByRole('region', { name: 'Group approve' })
  await expect(group.getByRole('checkbox', { name: /Select Confirm order/ }).first()).toBeChecked()
  await page.screenshot({ path: test.info().outputPath('group.png') })

  // Undo inside the five seconds: nothing reaches the server.
  await group.getByRole('button', { name: /^Approve \d+ orders$/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Nothing done yet.' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.waitForTimeout(5500)
  expect(confirmed).toHaveLength(0)

  // Untick one, approve the rest, and let the five seconds run out.
  await group
    .getByRole('checkbox', { name: /Select Confirm order/ })
    .first()
    .uncheck()
  const button = group.getByRole('button', { name: /^Approve \d+ orders$/ })
  const count = Number((await button.textContent())?.match(/\d+/)?.[0])
  await button.click()
  await expect(page.getByText(`${count} orders done`)).toBeVisible({ timeout: 10_000 })
  expect(confirmed).toHaveLength(count)
})

test('Home shows unmet demand with its reasons, and what customers talked about last night', async ({ page }) => {
  await page.goto('/home')
  const demand = page.getByRole('region', { name: /Unmet demand/ })
  await expect(demand).toContainText(/\d+\s*asked to buy/)
  await expect(demand.getByText('Asked for 20% off three sets; discounts need the team.')).toBeVisible()
  // Asked for, not in the catalogue (Palisade's missed searches), most asked first.
  await expect(demand.getByRole('list', { name: 'Not in your catalogue' }).getByRole('listitem').first()).toContainText(
    'red silk saree3×',
  )
  const themes = page.getByRole('region', { name: 'What customers talked about' })
  await expect(themes.getByText('Delivery outside the valley')).toBeVisible()
  // The top two only; the rest, with their quotes, are in Review.
  await expect(themes.getByRole('link', { name: 'See all in Review' })).toBeVisible()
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
  await needs
    .getByRole('button', { name: /more/ })
    .click()
    .catch(() => undefined)
  const broken = needs.getByRole('listitem').filter({ hasText: 'A test broke: Delivery to Pokhara' })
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

test('the timeline filters by kind, and a routine run opens with where it stopped', async ({ page }) => {
  await page.goto('/home?days=1')
  const timeline = page.getByRole('region', { name: 'What it did' })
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
