import { expect, test } from '@playwright/test'

/**
 * The Klaviyo-style flows a shop can add from Routines (reorder reminders, winning back past customers), each saying
 * what it can do: only report, ask first, or message customers.
 */
test('reorder and win-back routines are ready to add', async ({ page }) => {
  await page.goto('/routines?tab=templates')
  const prebuilt = page.getByRole('list', { name: 'Prebuilt routines' })
  await expect(page.getByText('Reorder reminders')).toBeVisible()
  await expect(page.getByText('Win back past customers')).toBeVisible()
  // Each says what it can do before it's turned on.
  const reorder = prebuilt.getByRole('listitem').filter({ hasText: 'Reorder reminders' })
  await expect(reorder).toContainText('Messages customers')
  const report = prebuilt.getByRole('listitem').filter({ hasText: 'Weekly sales report' }).first()
  await expect(report).toContainText('Only reports')
  // StoreClaw's competitor watch only reports; Prediko's restock asks before anything is ordered.
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Competitor watch' })).toContainText('Only reports')
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Weekly restock' })).toContainText('Asks you first')
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Yesterday’s money' })).toContainText('Only reports')
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Post your best again' })).toContainText(
    'Asks you first',
  )
  // Wassist's weekly top questions, turned into posts that wait for the owner.
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Posts from customer questions' })).toContainText(
    'Asks you first',
  )
  // StoreClaw's conversion alerts only report.
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Sales dip alert' })).toContainText('Only reports')
  // Minimal's carrier claims: drafted for the owner, never sent.
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Courier claims' })).toContainText('Only reports')
  // StoreClaw's product scout: from asked-for items and competitors, only reporting.
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Products worth adding' })).toContainText(
    'Only reports',
  )
  // Gorgias's Auto QA on the team's own replies.
  await expect(prebuilt.getByRole('listitem').filter({ hasText: 'Review team replies' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('routine-templates.png'), fullPage: true })
})
