import type { InspectorFixes, InspectorReport, Learning } from '@harbor/shared'
import { expect, type Page, test } from '@playwright/test'

const suggestion: Learning = {
  id: '00000000-0000-4000-8000-0000000000e1',
  kind: 'skill',
  status: 'proposed',
  title: 'Offer gift wrap on birthday orders',
  trigger: 'A customer says the order is a birthday present',
  content: '1. Offer gift wrap for NPR 100\n2. Ask for the name on the card',
  reason: 'Three customers asked for gift wrap this week and the AI handed each one over.',
  conversationIds: [],
  count: 3,
  playbookId: null,
  knowledgeSourceId: null,
  outcome: null,
  outcomeNote: null,
  createdAt: new Date().toISOString(),
}
const fixes: InspectorFixes = { days: 7, handovers: [], wrong: [] }
const report: InspectorReport = {
  days: 7,
  checked: 40,
  right: 38,
  flagged: 2,
  open: 0,
  fixed: 2,
  byAgent: [],
  bySkill: [],
  themes: [],
  flags: [],
}

/** Review with one suggestion to fix and nothing else; every list it reads is mocked, so nothing is saved or run. */
async function mockReview(page: Page) {
  await page.route('**/api/learning?status=proposed', (route) => route.fulfill({ json: [suggestion] }))
  await page.route('**/api/quality/fixes?**', (route) => route.fulfill({ json: fixes }))
  await page.route('**/api/quality/inspector*', (route) => route.fulfill({ json: report }))
  await page.route('**/api/learning/tests', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.abort(),
  )
}

/**
 * The Review page, kept simple: three tabs with one job each. To fix is one list, each line with its tag and actions
 * and its detail beside it; Tests is a line per agent with a New test menu; Results is the only place with numbers, in
 * one strip. Screenshots at desktop and phone width are the record.
 */
test('Review has three tabs: To fix, Tests and Results', async ({ page }) => {
  await mockReview(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/review')

  const tabs = page.getByRole('navigation', { name: 'Review' }).getByRole('link')
  await expect(tabs).toHaveText(['To fix1', 'Tests', 'Results'])

  // To fix: the suggestion is one line with its tag and actions; its explanation is only in the detail.
  const line = page.getByRole('list', { name: 'To fix' }).getByRole('listitem')
  await expect(line).toHaveCount(1)
  await expect(line.getByText('Skill', { exact: true })).toBeVisible()
  await expect(line.getByRole('button', { name: 'Approve' })).toBeVisible()
  await expect(line.getByRole('button', { name: 'Dismiss' })).toBeVisible()
  await expect(line).not.toContainText(suggestion.reason)
  await line.getByRole('button', { name: suggestion.title }).click()
  const detail = page.getByRole('region', { name: suggestion.title })
  await expect(detail).toContainText(suggestion.reason)
  await expect(detail).toContainText('Ask for the name on the card')
  await expect(page.getByText('Solved alone')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('to-fix.png') })

  // Tests: New test is a short menu of kinds of customer, not cards.
  await tabs.filter({ hasText: 'Tests' }).click()
  await page.getByRole('button', { name: 'New test' }).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveCount(8)
  await expect(menu.getByRole('menuitem', { name: 'The bargainer' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('tests-new-test.png') })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Run all' })).toBeVisible()

  // Results: one strip of numbers, and the period switch only here.
  await tabs.filter({ hasText: 'Results' }).click()
  for (const label of ['Solved alone', 'Orders from the AI', 'Right answers'])
    await expect(page.getByText(label, { exact: true })).toHaveCount(1)
  await expect(page.getByText('95%')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Period' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('results.png') })

  // Nothing to fix: one plain line, and no count on the tab.
  await page.route('**/api/learning?status=proposed', (route) => route.fulfill({ json: [] }))
  await page.goto('/review')
  await expect(page.getByText('All good. Nothing to fix.')).toBeVisible()
  await expect(tabs).toHaveText(['To fix', 'Tests', 'Results'])
})

test('on a phone, To fix opens a line full width and goes back', async ({ page }) => {
  await mockReview(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/review')
  const list = page.getByRole('list', { name: 'To fix' })
  await expect(list.getByRole('button', { name: 'Approve' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: test.info().outputPath('to-fix-phone.png') })

  await list.getByRole('button', { name: suggestion.title }).click()
  await expect(list).toBeHidden()
  const detail = page.getByRole('region', { name: suggestion.title })
  await expect(detail).toContainText(suggestion.reason)
  await expect(detail.getByRole('button', { name: 'Approve' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('to-fix-phone-detail.png') })
  await detail.getByRole('button', { name: 'To fix' }).click()
  await expect(list).toBeVisible()
})
