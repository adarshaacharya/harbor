import { expect, test } from '@playwright/test'

/**
 * The opt-out register (Delyt's): a teammate turns broadcasts off for a customer, and Broadcasts → Opt-outs shows who,
 * how and by whom. Turned back on at the end, which the register keeps too.
 */
test('turning broadcasts off for a customer is kept in the opt-out register', async ({ page }) => {
  const list = await page.request
    .get(`/api/contacts?segment=all&t=${encodeURIComponent(JSON.stringify({ search: 'Priya Rai' }))}`)
    .then((r) => r.json())
  const priya = list.items[0] as { id: string } | undefined
  if (!priya) throw new Error('The sample data needs Priya Rai')
  try {
    await page.request.patch(`/api/contacts/${priya.id}`, { data: { optedOut: true } })
    await page.goto('/broadcasts')
    await page.getByRole('button', { name: 'Opt-outs' }).click()
    const entry = page.getByRole('dialog', { name: 'Opt-outs' }).getByRole('listitem').first()
    await expect(entry).toContainText('Priya Rai')
    await expect(entry).toContainText('stopped broadcasts')
    await expect(entry).toContainText('Turned off on their profile · Test Owner')
    await page.screenshot({ path: test.info().outputPath('opt-outs.png') })
  } finally {
    await page.request.patch(`/api/contacts/${priya.id}`, { data: { optedOut: false } })
  }
})
