import { expect, test } from '@playwright/test'

/**
 * Correcting an AI reply, on the sample data (Mina's chat, where the AI sent a payment link): the better answer goes
 * into the shop's knowledge under her question, and the chat gets a private note. The knowledge entry is removed at
 * the end so runs don't pile up.
 */
test('a corrected reply goes into the knowledge', async ({ page }) => {
  const answer = 'We take eSewa, Khalti and cash on delivery inside the valley.'
  // Whether it's also a rule is asked of the shop's AI: answered here (keep-as-rule.spec.ts covers it).
  await page.route('**/api/playbooks/rule-draft', (route) => route.fulfill({ json: { draft: null } }))
  await page.goto('/inbox')
  await page
    .getByRole('link', { name: /Mina Lama/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Correct' }).first().click()
  await page.getByLabel('What it should have said').fill(answer)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved to your knowledge')).toBeVisible()
  await expect(page.getByText(`Corrected the AI’s reply. Next time: ${answer}`)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('corrected.png') })

  const sources = (await page.request.get('/api/knowledge').then((r) => r.json())) as { id: string; title: string }[]
  const corrections = sources.find((s) => s.title === 'Answers you corrected')
  expect(corrections).toBeTruthy()
  const detail = await page.request.get(`/api/knowledge/${corrections?.id}`).then((r) => r.json())
  expect(detail.content).toContain('## I’ll take the red kurta in M, how do I pay?')
  expect(detail.content).toContain(answer)
  await page.request.delete(`/api/knowledge/${corrections?.id}`)
})
