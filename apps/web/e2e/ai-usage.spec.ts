import { execSync } from 'node:child_process'
import { type AiUsageReport, formatUsd, USAGE_CHANNEL_LABELS, type UsageChannel } from '@harbor/shared'
import { expect, test } from '@playwright/test'

const server = new URL('../../server', import.meta.url).pathname
const demo = (flag = '') =>
  execSync(`npx tsx --env-file=../../.env scripts/usage-demo.ts ${flag}`, { cwd: server, encoding: 'utf8' })

type Demo = { conversationId: string; channel: UsageChannel; runId: string; routineId: string; agent: string | null }
let seeded: Demo

/**
 * The usage page (Settings › Models, keys & usage › Usage) with sample usage dated last month: a costly WhatsApp chat,
 * a costly routine run and an owner-made agent's task (scripts/usage-demo.ts; no AI calls). The page's numbers must
 * match the report the server builds: the one number, then one switch for where it went (agent, channel, model, or
 * the costliest chats and runs linking to where they happened), and the download. Captured wide and on a phone.
 */
test.beforeAll(() => {
  const out = demo()
  seeded = JSON.parse(out.match(/USAGE_DEMO=(.+)/)?.[1] ?? 'null')
  if (!seeded) throw new Error('usage demo printed nothing')
})
test.afterAll(() => demo('--remove'))

test('the usage page shows one number, then where it went by agent, channel, model or top cost', async ({ page }) => {
  const report: AiUsageReport = await (await page.request.get('/api/ai/usage?range=last-month')).json()
  // The sample chat's channel was found from the chat when the call was recorded.
  expect(seeded.channel).toBe('whatsapp')

  await page.goto('/settings/ai-model?tab=usage&range=last-month')
  await expect(page.getByRole('tab', { name: 'Last month' })).toHaveAttribute('aria-selected', 'true')
  const spent = page.getByRole('region', { name: 'Spent' })
  await expect(page.getByTestId('usage-hero')).toHaveText(formatUsd(report.total.cost))
  if (report.results.aiOrders > 0)
    await expect(page.getByTestId('usage-orders')).toHaveText(report.results.aiOrders.toLocaleString())
  // No sentence under the title: numbers and names only.
  await expect(page.getByText('Your AI provider’s bill')).toHaveCount(0)
  // One switch for the chart and the list: no second row of tabs.
  const by = page.getByRole('tablist', { name: 'By' })
  await expect(page.getByRole('tablist')).toHaveCount(3)

  // Agents: the sales agent took the chat, the operations agent the routine run, and the owner's agent its task.
  await expect(page.getByRole('figure', { name: 'AI spend per day by agent' })).toBeVisible()
  const agents = page.getByRole('list', { name: 'Spend by agent' })
  for (const a of report.agents.filter((a) => a.key === 'sales' || a.key === 'assistant' || a.key === seeded.agent)) {
    await expect(agents.getByRole('listitem').filter({ hasText: a.name })).toContainText(formatUsd(a.cost))
  }
  await page.screenshot({ path: test.info().outputPath('usage-wide.png') })

  // Channels: WhatsApp's line is its share of the report; work outside chats has a plain name.
  await by.getByRole('tab', { name: 'Channels' }).click()
  const channels = page.getByRole('list', { name: 'Spend by channel' })
  const whatsapp = report.channels.find((c) => c.channel === seeded.channel)
  expect(whatsapp?.cost).toBeGreaterThanOrEqual(3.21)
  await expect(channels.getByRole('listitem').filter({ hasText: USAGE_CHANNEL_LABELS[seeded.channel] })).toContainText(
    formatUsd(whatsapp?.cost ?? 0),
  )
  await expect(channels).toContainText('Assistant & routines')
  await channels.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('usage-channels.png') })

  // Models: tokens show here only. The unpriced note opens it too.
  await by.getByRole('tab', { name: 'Models' }).click()
  const writer = page
    .getByRole('table', { name: 'Spend by model' })
    .getByRole('row')
    .filter({ hasText: 'e2e/demo-writer' })
  await expect(writer).toContainText('222K')
  await expect(writer).toContainText(formatUsd(5.61))
  if (report.total.unpricedCalls > 0) {
    await by.getByRole('tab', { name: 'Agents' }).click()
    await spent.getByRole('button', { name: /without a price/ }).click()
    await expect(by.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true')
  }

  // Top costs: the chat and the run, each opening where it happened.
  await by.getByRole('tab', { name: 'Top costs' }).click()
  const top = page.getByRole('list', { name: 'Top costs' })
  await expect(top.locator(`a[href="/routines/${seeded.routineId}/runs/${seeded.runId}"]`)).toBeVisible()
  const chatLink = top.locator(`a[href="/inbox/${seeded.conversationId}"]`)
  await expect(chatLink).toContainText(formatUsd(3.21))
  await top.scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('usage-top-costs.png') })

  // The download has the sample rows, a day at a time.
  const csv = await (await page.request.get('/api/ai/usage/export?range=last-month')).text()
  expect(csv.split('\n')[0]).toBe(
    'Date,For,Agent,Channel,Provider,Model,Calls,Input tokens,Cached tokens,Output tokens,Audio seconds,Cost (USD)',
  )
  expect(csv).toMatch(/Customer chats,Shop assistant,WhatsApp,openrouter,e2e\/demo-writer,1,120000,60000,8000,0,3\.21/)

  await chatLink.click()
  await expect(page).toHaveURL(new RegExp(`/inbox/${seeded.conversationId}`))

  // On a phone: one column, nothing wider than the screen.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/settings/ai-model?tab=usage&range=last-month')
  await expect(page.getByTestId('usage-hero')).toHaveText(formatUsd(report.total.cost))
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('tab', { name: 'Last month' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('usage-phone.png') })
  await page.getByRole('list', { name: 'Spend by agent' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('usage-phone-agents.png') })
})
