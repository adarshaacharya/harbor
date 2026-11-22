import { expect, test } from '@playwright/test'

/**
 * A ready-made agent from the library: one click adds Returns as a draft with its words and tools filled in. Removed
 * at the end, and any left by a run that stopped halfway are removed first.
 */
test('a library agent is added as a draft, ready to change', async ({ page }) => {
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as { id: string; name: string }[]
  for (const a of agents.filter((a) => a.name === 'Returns')) await page.request.delete(`/api/agents/${a.id}`)

  await page.goto('/agents')
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.getByRole('dialog', { name: 'Library' })).toBeVisible()
  // Fcomation's phone-shop pack is in the library too.
  await expect(page.getByRole('button', { name: 'Add Phone advisor' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('library.png') })
  await page.getByRole('button', { name: 'Add Returns' }).click()

  await expect(page).toHaveURL(/\/agents\/returns/)
  await expect(page.getByRole('button', { name: 'Go live' })).toBeVisible()
  const tabs = page.getByRole('navigation', { name: 'Returns' })
  await tabs.getByRole('link', { name: 'Instructions' }).click()
  await expect(page.getByLabel('When it steps in')).toHaveValue(/a damaged or wrong item/)
  await tabs.getByRole('link', { name: 'Tools' }).click()
  await expect(page.getByRole('switch', { name: 'Returns' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Take and change orders' })).not.toBeChecked()

  await page.goto('/agents')
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.getByRole('button', { name: 'Returns added' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.request.delete('/api/agents/returns')
})
