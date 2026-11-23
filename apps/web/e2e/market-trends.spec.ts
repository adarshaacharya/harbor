import { execSync } from 'node:child_process'
import { expect, test } from '@playwright/test'

const server = new URL('../../server', import.meta.url).pathname
const demo = (flag = '') =>
  execSync(`npx tsx --env-file=../../.env scripts/trends-demo.ts ${flag}`, { cwd: server, stdio: 'inherit' })

/**
 * Market trends (Products → Trends), with two sample reports and no AI: a plan waits for the owner's OK (they drop a
 * question and start it); a ready report shows its summary, ideas (Sidekick's cards), findings with sources as site
 * chips (Perplexity), and quotes with dates when opened. "Do it" hands the idea to the assistant with its sources;
 * dismissing asks why and keeps it under Dismissed. Starting a new report from the page plans it.
 */
test.beforeAll(() => demo())
test.afterAll(() => demo('--remove'))

test('market trends: plan, report, ideas, sources', async ({ page }) => {
  // The plan answer and a new report are the AI's; the test answers them.
  let plan: { approved: boolean; brief?: { questions: unknown[] } } | null = null
  await page.route('**/api/trends/*/plan', async (route) => {
    plan = route.request().postDataJSON()
    await route.fulfill({ json: { ok: true } })
  })

  await page.goto('/products')
  // The page keeps its table state in the address as it loads, so open the link's target directly.
  await expect(page.getByRole('link', { name: 'Trends' })).toHaveAttribute('href', '/products/trends')
  await page.goto('/products/trends')
  const reports = page.getByRole('navigation', { name: 'Reports' })
  await expect(reports).toContainText('Waiting for you')

  // The plan: drop one question, then start.
  await reports.getByRole('button', { name: /Festive kurtas in Nepal/ }).click()
  const planCard = page.getByRole('region', { name: 'Plan' })
  await expect(planCard).toContainText('What the AI will look into')
  await expect(planCard).toContainText('4 searches')
  await page.screenshot({ path: test.info().outputPath('plan.png') })
  await planCard.getByRole('checkbox', { name: /rival shops price/ }).click()
  await expect(planCard).toContainText('3 searches')
  await planCard.getByRole('button', { name: 'Start research' }).click()
  await expect.poll(() => plan?.approved).toBe(true)
  expect(plan?.brief?.questions).toHaveLength(2)

  // The ready report.
  await reports.getByRole('button', { name: /Kurtas this month/ }).click()
  await expect(page.getByText(/Chikankari is the festive style/)).toBeVisible()
  const ideas = page.getByRole('region', { name: 'Ideas' })
  await expect(ideas).toContainText('Add a chikankari kurta')
  const findings = page.getByRole('region', { name: 'Findings' })
  await expect(findings).toContainText('Rising')
  await expect(findings).toContainText('fashion.example')
  await expect(findings).toContainText('Strong signal')
  await page.screenshot({ path: test.info().outputPath('report.png'), fullPage: true })

  // A finding opens to its quotes, each with its site and date.
  await findings.getByRole('button', { name: /Chikankari kurtas are the style/ }).click()
  await expect(findings.getByText(/most searched kurta style ahead of Dashain/)).toBeVisible()
  await expect(findings.getByRole('button', { name: /kathmandupost\.example ·/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('finding-open.png'), fullPage: true })

  // A site chip opens that page beside the report (Perplexity): the quote marked in the text around it.
  await findings.getByRole('button', { name: 'kathmandupost.example' }).first().click()
  const panel = page.getByRole('dialog')
  await expect(panel).toContainText('New Road festive rush begins')
  await expect(panel.locator('mark')).toContainText('sold out within a week')
  await expect(panel.getByRole('link', { name: 'Open original' })).toHaveAttribute(
    'href',
    'https://kathmandupost.example/new-road-festive-rush',
  )
  await page.waitForTimeout(400) // the panel slides in
  await page.screenshot({ path: test.info().outputPath('source-panel.png') })
  await page.keyboard.press('Escape')

  // "Ask about it": the assistant opens on this report.
  await page.getByRole('button', { name: 'Ask about it' }).click()
  await expect(
    page.getByRole('textbox').filter({ hasText: /About the market trends report "Kurtas this month"/ }),
  ).toBeVisible()
  await page.keyboard.press('Escape')

  // "Do it": the assistant opens with the idea and its sources.
  await ideas.getByRole('button', { name: 'Do it' }).first().click()
  await expect(page.getByRole('textbox').filter({ hasText: /Add a chikankari kurta/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // Dismiss with a reason: it moves under Dismissed.
  await ideas.getByRole('button', { name: 'Dismiss' }).first().click()
  await page.getByRole('button', { name: 'Not for my shop' }).click()
  const archived = page.getByRole('region', { name: 'Archived' })
  await expect(archived).toContainText('Dismissed · 1')
  await archived.getByRole('button', { name: /Dismissed/ }).click()
  await expect(archived).toContainText('Not for my shop')

  // Asking for a new report plans it (answered by the test).
  await page.route('**/api/trends', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await route.fulfill({ status: 201, json: { id: '00000000-0000-4000-8000-000000000001' } })
  })
  await page.getByRole('button', { name: 'New report' }).click()
  await page.getByLabel('What to look into').fill('What phones are selling now?')
  await page.getByRole('button', { name: 'Plan it' }).click()
  await expect(page).toHaveURL(/report=00000000-0000-4000-8000-000000000001/)
})
