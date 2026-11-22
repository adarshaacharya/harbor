import { expect, test } from '@playwright/test'

/**
 * The Klaviyo-style flows a shop can add from Routines (reorder reminders, winning back past customers), each saying
 * what it can do: only report, ask first, or message customers.
 */
test('reorder and win-back routines are ready to add', async ({ page }) => {
  await page.goto('/routines?tab=templates')
  await expect(page.getByText('Reorder reminders')).toBeVisible()
  await expect(page.getByText('Win back past customers')).toBeVisible()
  // Each says what it can do before it's turned on.
  const reorder = page.getByRole('article').filter({ hasText: 'Reorder reminders' })
  await expect(reorder).toContainText('Messages customers')
  const report = page.getByRole('article').filter({ hasText: 'Weekly sales report' }).first()
  await expect(report).toContainText('Only reports')
  // StoreClaw's competitor watch only reports; Prediko's restock asks before anything is ordered.
  await expect(page.getByRole('article').filter({ hasText: 'Competitor watch' })).toContainText('Only reports')
  await expect(page.getByRole('article').filter({ hasText: 'Weekly restock' })).toContainText('Asks you first')
  await expect(page.getByRole('article').filter({ hasText: 'Yesterday’s money' })).toContainText('Only reports')
  await expect(page.getByRole('article').filter({ hasText: 'Post your best again' })).toContainText('Asks you first')
  // Wassist's weekly top questions, turned into posts that wait for the owner.
  await expect(page.getByRole('article').filter({ hasText: 'Posts from customer questions' })).toContainText(
    'Asks you first',
  )
  // StoreClaw's conversion alerts only report.
  await expect(page.getByRole('article').filter({ hasText: 'Sales dip alert' })).toContainText('Only reports')
  // Minimal's carrier claims: drafted for the owner, never sent.
  await expect(page.getByRole('article').filter({ hasText: 'Courier claims' })).toContainText('Only reports')
  // StoreClaw's product scout: from asked-for items and competitors, only reporting.
  await expect(page.getByRole('article').filter({ hasText: 'Products worth adding' })).toContainText('Only reports')
  // Gorgias's Auto QA on the team's own replies.
  await expect(page.getByRole('article').filter({ hasText: 'Review team replies' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('routine-templates.png'), fullPage: true })
})
