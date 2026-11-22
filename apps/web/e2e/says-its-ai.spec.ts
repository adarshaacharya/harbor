import { expect, test } from '@playwright/test'

/** EU AI Act, Article 50: on by default, the owner can turn it off, and it's kept. Set back after. */
test('the AI says it is an AI unless the owner turns that off', async ({ page }) => {
  await page.goto('/agents/sales?tab=instructions')
  const says = page.getByRole('switch', { name: 'Says it’s an AI' })
  await expect(says).toBeChecked()
  await says.click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved. The AI uses it from the next reply.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Says it’s an AI' })).not.toBeChecked()
  const settings = (await page.request.get('/api/ai/settings').then((r) => r.json())) as { saysItsAi: boolean }
  expect(settings.saysItsAi).toBe(false)
  await page.screenshot({ path: test.info().outputPath('says-its-ai.png') })
  await page.request.patch('/api/ai/settings', { data: { saysItsAi: true } })
})
