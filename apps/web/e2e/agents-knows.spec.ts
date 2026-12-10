import type { AgentsKnows } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * What the AI knows (Manifest's knowledge model): Agents › Knowledge opens with what the AI reads, counted, and what
 * customers asked about in the last 30 days, each topic with a quote, whether the AI handled it, and its chats.
 * On the sample data; nothing is changed.
 */
test('the Knowledge tab shows what the AI knows and what customers ask about', async ({ page }) => {
  const knows = (await page.request.get('/api/agents/knows').then((r) => r.json())) as AgentsKnows
  await page.goto('/agents?tab=knowledge')
  const section = page.getByRole('region', { name: 'What the AI knows' })
  await expect(section.getByText('Products for sale', { exact: true })).toBeVisible()
  await expect(section.getByText(knows.products.forSale.toLocaleString('en'), { exact: true }).first()).toBeVisible()
  await expect(section.getByText('Remembered', { exact: true })).toBeVisible()
  const topics = section.getByRole('list', { name: 'What customers ask about' })
  if (knows.topics.length) {
    const first = knows.topics[0]
    if (!first) return
    await topics.getByRole('button', { name: new RegExp(first.title) }).click()
    if (first.conversationIds.length) {
      await topics.getByRole('link', { name: 'Chat 1' }).click()
      await expect(page).toHaveURL(new RegExp(`/inbox/${first.conversationIds[0]}`))
      await page.goBack()
    }
  } else {
    await expect(section.getByText('Grouped each night from the day’s chats.')).toBeVisible()
  }
  await page.goto('/agents?tab=knowledge')
  await expect(section.getByText('Remembered', { exact: true })).toBeVisible()
  if (knows.topics[0]) await section.getByRole('button', { name: new RegExp(knows.topics[0].title) }).click()
  await page.screenshot({ path: test.info().outputPath('ai-knows.png') })
})
