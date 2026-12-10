import type { AgentsKnows, KnowledgeSource, Learning } from '@harbor/shared'
import { expect, test } from '@playwright/test'

/**
 * Agents › Knowledge as a library: a card for each place the AI learns from, the entries as a list with quick filters
 * and search, one line on how often the AI could answer (its misses linking to Review), and what customers ask about
 * as a few topics, with near-duplicate titles merged. A written entry is added for the test and removed at the end.
 */
test('the Knowledge tab shows sources as cards, filters and searches entries, and merges topics', async ({ page }) => {
  const title = `E2E note ${Date.now()}`
  const made = (await page.request
    .post('/api/knowledge', { data: { title, content: 'We gift-wrap any order for free.' } })
    .then((r) => r.json())) as KnowledgeSource
  try {
    const knows = (await page.request.get('/api/agents/knows').then((r) => r.json())) as AgentsKnows
    const decided = (await page.request.get('/api/learning?status=decided').then((r) => r.json())) as Learning[]
    const sources = (await page.request.get('/api/knowledge').then((r) => r.json())) as KnowledgeSource[]
    const learnedIds = new Set(decided.flatMap((d) => (d.knowledgeSourceId ? [d.knowledgeSourceId] : [])))
    const learnedEntry = sources.find((s) => learnedIds.has(s.id))

    await page.goto('/agents?tab=knowledge')
    const reads = page.getByRole('region', { name: 'What it reads' })
    const card = (name: string) => reads.getByRole('listitem').filter({ hasText: name })
    for (const name of ['Shop basics', 'Products', 'Your notes & pages', 'Learned from chats', 'Customer memory'])
      await expect(card(name)).toBeVisible()
    await expect(card('Shop basics')).toContainText(/\d of \d filled/)
    if (knows.products.forSale)
      await expect(card('Products')).toContainText(`${knows.products.forSale.toLocaleString('en')} for sale`)
    if (knows.remembered)
      await expect(card('Customer memory')).toContainText(
        `${knows.remembered.toLocaleString('en')} customers remembered`,
      )
    // No stat strip and no technical footer.
    await expect(page.getByText('characters in use')).toHaveCount(0)
    await expect(page.getByText('Customer fields', { exact: true })).toHaveCount(0)

    // The entries: title, type and when; on/off and actions show on hover.
    const list = page.getByRole('list', { name: 'Knowledge entries' })
    const row = list.getByRole('listitem').filter({ hasText: title })
    await expect(row).toContainText('Written')
    const toggle = row.getByRole('switch', { name: `Use ${title}` })
    await page.mouse.move(0, 0)
    await expect(toggle.locator('xpath=..')).toHaveCSS('opacity', '0')
    await row.hover()
    await expect(toggle.locator('xpath=..')).toHaveCSS('opacity', '1')
    await page.screenshot({ path: test.info().outputPath('knowledge-library.png'), fullPage: true })

    // A card filters the list; pressing it again shows everything.
    await card('Your notes & pages').getByRole('button').click()
    await expect(card('Your notes & pages').getByRole('button')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^Written/, pressed: true })).toBeVisible()
    await expect(row).toBeVisible()
    if (learnedEntry) await expect(list.getByText(learnedEntry.title, { exact: true })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('knowledge-written.png') })
    if (learnedEntry) {
      await card('Learned from chats').getByRole('button').click()
      await expect(list.getByText(learnedEntry.title, { exact: true })).toBeVisible()
      await expect(row).toHaveCount(0)
      await expect(list.getByRole('listitem').filter({ hasText: learnedEntry.title })).toContainText('Learned')
    }
    await page.getByRole('button', { name: /^All/ }).click()
    await expect(row).toBeVisible()

    // Search.
    const search = page.getByRole('searchbox', { name: 'Search knowledge' })
    await search.fill(title.slice(4))
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await expect(row).toBeVisible()
    await search.fill('no entry is called this')
    await expect(page.getByText('Nothing matches. Try other words.')).toBeVisible()
    await search.fill('')

    // What customers ask: topics merged, so no two start with the same word.
    const ask = page.getByRole('region', { name: /What customers ask/ })
    if (knows.topics.length) {
      const chips = ask.getByRole('list', { name: 'Top topics' }).getByRole('listitem')
      await expect(chips).toHaveCount(knows.topics.length)
      const heads = (await chips.allInnerTexts()).map((t) => t.split(/[^\p{L}\p{N}]+/u)[0]?.toLowerCase())
      expect(new Set(heads).size).toBe(heads.length)
      await expect(chips.first()).toContainText(`${Math.round((knows.topics[0]?.share ?? 0) * 100)}%`)
      await ask.screenshot({ path: test.info().outputPath('knowledge-topics.png') })
    }
    // The gaps line links to Review's To fix list.
    const { asked, missed, open } = knows.questions
    if (open) {
      await ask.getByRole('link', { name: `${open} it couldn’t answer` }).click()
      await expect(page).toHaveURL(/\/review$/)
      await expect(page.getByRole('link', { name: /^To fix/ })).toHaveAttribute('aria-current', 'page')
      await page.goBack()
    } else if (asked && !missed) await expect(ask.getByText('Answers every question so far')).toBeVisible()

    // Shop basics opens its editor; the header's New menu adds knowledge.
    await card('Shop basics').getByRole('button').click()
    const basics = page.getByRole('dialog', { name: 'Shop basics' })
    await expect(basics.getByLabel('Location')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('knowledge-basics.png') })
    await basics.getByRole('button', { name: 'Cancel' }).click()
    await expect(basics).toBeHidden()
    await page.getByRole('button', { name: 'New' }).click()
    await page.getByRole('menuitem', { name: 'Knowledge' }).click()
    await expect(page.getByRole('dialog', { name: 'Add knowledge' })).toBeVisible()
    await page.keyboard.press('Escape')

    // Phone width: the cards stack and the row actions stay shown.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(card('Products')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('knowledge-phone.png'), fullPage: true })
  } finally {
    await page.request.delete(`/api/knowledge/${made.id}`)
  }
})
