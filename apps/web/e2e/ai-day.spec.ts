import { expect, test } from '@playwright/test'

/**
 * The AI's day end to end on the sample data (apps/server/scripts/ai-day-demo.ts): the four numbers, what needs the
 * owner (money held, a person waiting, posts, an action approved often enough to let it run alone), the timeline's
 * filters, and a routine run in the side panel with where it stopped and its Undo. Approving is answered by the
 * test, so nothing real is refunded.
 */

test('the day shows its numbers and what needs the owner, most urgent first', async ({ page }) => {
  await page.goto('/ai-day?days=1')
  const tiles = page.getByRole('definition')
  for (const label of ['Sold by AI', 'Chats solved', 'Paid in', 'AI cost'])
    await expect(page.getByRole('term').filter({ hasText: label })).toBeVisible()
  await expect(tiles.filter({ hasText: /slip checked/ })).toBeVisible()

  const needs = page.getByRole('region', { name: /Needs you/ })
  const cards = needs.getByRole('listitem')
  await expect(cards.first()).toContainText('Money')
  await expect(cards.first()).toContainText('Refund NPR 2,450')
  await expect(cards.first().getByRole('button', { name: 'Refund' })).toBeVisible()
  await expect(needs.getByText('You approved this 12 times. Let the AI do it on its own?')).toBeVisible()
  await expect(needs.getByText(/Priya Rai is waiting/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('day.png'), fullPage: true })
})

test('Always allow lets an often-approved action run on its own', async ({ page }) => {
  let sent: unknown
  await page.route('**/api/approvals/*/approve', (route) => {
    sent = route.request().postDataJSON()
    return route.fulfill({ json: { ok: true, done: 'Booked', ruleId: crypto.randomUUID() } })
  })
  await page.goto('/ai-day?days=1')
  const card = page.getByRole('listitem').filter({ hasText: 'Book Pathao for 3 Kathmandu orders' })
  await card.getByRole('button', { name: 'Always allow' }).click()
  await expect(page.getByText('Done. It won’t ask for 30 days')).toBeVisible()
  expect(sent).toEqual({ allow: { scope: 'agent', days: 30 } })
})

test('the timeline filters by kind, and a routine run opens with where it stopped', async ({ page }) => {
  await page.goto('/ai-day?days=1')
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
