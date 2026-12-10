import { expect, test } from '@playwright/test'

/**
 * The Agents page: a strip that says how the AI is doing (working now, handled alone, tests, spend), then each agent
 * with its line icon, where it works, its week and its cost. Captured wide, in dark mode and on a phone.
 */
test('the agents page shows how the AI is doing and each agent with its icon', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/agents')

  for (const label of ['Working now', 'Handled alone, 7 days', 'Tests passing', 'Spent this month']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  }
  await expect(page.getByRole('heading', { name: 'Talks to customers' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Works for you' })).toBeVisible()

  // Each agent wears a line icon, not a coloured letter.
  const sales = page.getByRole('link', { name: /Shop assistant/ })
  await expect(sales.locator('svg').first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agents-wide.png') })

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: test.info().outputPath('agents-dark.png') })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // Phones: the strip scrolls sideways and each row keeps its status and cost under the name.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByText('Working now', { exact: true }).first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agents-phone.png'), fullPage: true })

  await page.setViewportSize({ width: 1440, height: 900 })
  await sales.click()
  await expect(page).toHaveURL(/\/agents\/sales/)
})

/**
 * The page has four tabs with one idea each, said once at the top; agents are cards that open the agent; ready-made
 * skills show once (never also as the shop's own); and everything new starts from the one New menu.
 */
test('the agents page splits agents, skills, knowledge and chat pages, with agents as cards', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/agents')
  const tabs = page.getByRole('navigation', { name: 'Agents' })
  for (const tab of ['Agents', 'Skills', 'Knowledge', 'Artifacts'])
    await expect(tabs.getByRole('link', { name: new RegExp(`^${tab}`) })).toBeVisible()

  // Agents are cards in a grid: name, job, status and cost, the whole card a link.
  const customers = page.getByRole('region', { name: /^Talks to customers/ })
  const card = customers.getByRole('link', { name: /Shop assistant/ })
  await expect(card).toContainText(/On|Working now|Paused|Off/)
  await expect(card).toContainText('$')
  await page.screenshot({ path: test.info().outputPath('agent-cards.png') })

  // One New menu holds everything new; no "New" buttons repeat in the tabs.
  await page.getByRole('button', { name: 'New' }).click()
  for (const item of ['Agent', 'Skill', 'Artifact', 'Agent from a file', 'Skill from a file'])
    await expect(page.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  // Skills: your own as cards, and prebuilt ones on their own sub-tab, each once, with Add or Remove.
  await tabs.getByRole('link', { name: /^Skills/ }).click()
  await expect(page).toHaveURL(/tab=skills/)
  const yours = page.getByRole('region', { name: 'Your skills' })
  await expect(yours.getByRole('listitem').first()).toBeVisible()
  await expect(page.getByRole('region', { name: 'Prebuilt skills' })).toHaveCount(0)
  // Cards add and remove; no switches.
  await expect(yours.getByRole('switch')).toHaveCount(0)
  await expect(yours.getByRole('button', { name: /^Remove / }).first()).toBeVisible()
  await expect(page.getByText('More ideas')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'New skill' })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('skills-tab.png'), fullPage: true })
  await page.getByRole('link', { name: /^Prebuilt/ }).click()
  await expect(page).toHaveURL(/view=browse/)
  const ready = page.getByRole('region', { name: 'Prebuilt skills' })
  await expect(ready.getByRole('listitem').first()).toBeVisible()
  const names = await ready
    .getByRole('listitem')
    .getByRole('button', { name: /^(Add|Remove) / })
    .all()
  expect(names.length).toBeGreaterThan(0)
  const readyNames = await ready.getByRole('listitem').locator('button.truncate').allTextContents()
  expect(new Set(readyNames).size).toBe(readyNames.length)
  await expect(ready.getByRole('switch')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('prebuilt-skills.png'), fullPage: true })

  // New, Skill opens the skill editor.
  await page.getByRole('button', { name: 'New' }).click()
  await page.getByRole('menuitem', { name: 'Skill', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')

  // Knowledge: what the AI knows, then what it reads.
  await tabs.getByRole('link', { name: /^Knowledge/ }).click()
  await expect(page.getByRole('heading', { name: 'What it reads' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('knowledge-tab.png'), fullPage: true })

  // Artifacts have their own tab, with yours and prebuilt ones.
  await page.goto('/agents?tab=artifacts')
  await expect(tabs.getByRole('link', { name: /^Artifacts/ })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: /^Prebuilt/ }).click()
  await expect(page.getByRole('list', { name: 'Prebuilt artifacts' })).toBeVisible()

  // A card opens its agent.
  await page.goto('/agents')
  await card.click()
  await expect(page).toHaveURL(/\/agents\/sales/)
})
