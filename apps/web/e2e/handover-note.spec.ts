import { expect, test } from '@playwright/test'

/**
 * The note the AI leaves when it hands a chat over sits above the reply box: what it checked, what the customer
 * wants, what to do next. The note itself comes from a model, so the route is mocked; this checks how it shows.
 */
test('the handover note shows above the reply box', async ({ page }) => {
  await page.route('**/api/conversations/*/handover-note', (route) =>
    route.fulfill({
      json: {
        reason: 'Customer asked for a refund',
        note: {
          checked: 'Order #1042, paid, not shipped',
          wants: 'A refund for the blue kurta',
          next: 'Approve or decline the refund',
        },
      },
    }),
  )
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Priya Rai/ })
    .first()
    .click()
  const note = page.getByRole('region', { name: 'Handover note' })
  await expect(note).toBeVisible()
  await expect(note.getByText('Checked')).toBeVisible()
  await expect(note.getByText('A refund for the blue kurta')).toBeVisible()
  await expect(note.getByText('Approve or decline the refund')).toBeVisible()
})
