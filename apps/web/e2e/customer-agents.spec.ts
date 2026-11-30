import { expect, test } from '@playwright/test'

/**
 * The shop makes an agent that talks to customers: it starts as a draft with its "when it steps in" words, goes
 * live, and shows among the abilities, under "Your own". Its page is one screen with a test chat beside it. It starts able only to
 * look things up; the owner switches on more. Which chats it gets is the Decisions model's call (checked without a
 * model in route-check); this covers the owner's side. The agent is removed at the end.
 */
test('a customer agent starts as a draft and goes live', async ({ page }) => {
  // A run that stopped halfway leaves its agent behind: start clean.
  const agents = (await page.request.get('/api/agents').then((r) => r.json())) as { id: string; name: string }[]
  for (const a of agents.filter((a) => a.name.startsWith('Order tracking'))) {
    await page.request.delete(`/api/agents/${a.id}`)
  }
  await page.goto('/agents')
  // New agent opens the Architect's start screen; the form is one click away.
  await page.getByRole('link', { name: 'New agent' }).click()
  await page.getByRole('button', { name: 'Fill in a form instead' }).click()
  await page.getByRole('radio', { name: /Talks to customers/ }).check()
  await page.getByLabel('Name').fill('Order tracking')
  await page.getByLabel('What it does').fill('Tells customers where their order is')
  await page.getByLabel('When it steps in').fill('Where an order is, delivery time and tracking')
  await page.getByRole('button', { name: 'Create agent' }).click()

  await expect(page).toHaveURL(/\/agents\/order-tracking/)
  // A draft: it takes no chats until it goes live.
  await expect(page.getByRole('button', { name: 'Go live' })).toBeVisible()
  // One screen: when it answers, its steps and hand-over reasons, Never, tools and skills, with Try it beside them.
  for (const part of ['Steps', 'Hands to you when', 'Never', 'What it can do', 'Skills'])
    await expect(page.getByRole('heading', { name: part, exact: true })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Try it' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('agent.png') })

  // It starts able to look, not to change anything; the owner switches on more.
  await expect(page.getByRole('switch', { name: 'Look up orders' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Take and change orders' })).not.toBeChecked()
  await page.getByRole('switch', { name: 'Returns' }).click()
  await expect(page.getByRole('switch', { name: 'Returns' })).toBeChecked()
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Returns' })).toBeChecked()
  await page.screenshot({ path: test.info().outputPath('tools.png') })
  // Tried with one customer first: it answers only them while it's a draft.
  const trying = page.getByRole('region', { name: 'Try it with' })
  await trying.getByRole('button', { name: 'Add' }).click()
  await page.getByPlaceholder('Search customers').fill('Priya')
  await page
    .getByRole('option', { name: /Priya Rai/ })
    .first()
    .click()
  await expect(trying.getByText('Priya Rai')).toBeVisible()
  // Among the abilities (under "Your own", beside the Library's own Order tracking), a draft tried with one customer.
  const own = async () => {
    await page.goto('/agents')
    await page.getByRole('navigation', { name: 'Ability sections' }).getByRole('button', { name: 'Your own' }).click()
    return page
      .getByRole('region', { name: 'Abilities' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: 'Order tracking', exact: true }) })
  }
  await expect(await own()).toContainText('A draft · trying with 1 customer')
  await page.goto('/agents/order-tracking')

  // Going live shows what it will do first: what it looks up, what it changes, what it never does, its tests.
  await page.getByRole('button', { name: 'Go live' }).click()
  const summary = page.getByRole('dialog', { name: 'Put Order tracking live?' })
  await expect(summary).toContainText('Look up orders')
  await expect(summary).toContainText('Returns')
  await expect(summary).toContainText('Anything with money still asks you first.')
  await page.screenshot({ path: test.info().outputPath('go-live.png') })
  await summary.getByRole('button', { name: 'Go live' }).click()
  await expect(page.getByRole('button', { name: 'Back to draft' })).toBeVisible()

  await expect(page.getByLabel('When it steps in')).toHaveValue('Where an order is, delivery time and tracking')

  const card = await own()
  await expect(card.getByRole('switch', { name: 'Order tracking on' })).toBeChecked()
  await expect(card).toContainText('0 chats this week')
  await page.screenshot({ path: test.info().outputPath('agents.png') })

  await page.goto('/agents/order-tracking')
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Remove agent' }).click()
  await page.getByRole('button', { name: 'Remove' }).click()
  await expect(page).toHaveURL(/\/agents$/)
  const left = (await page.request.get('/api/agents').then((r) => r.json())) as { id: string }[]
  expect(left.some((a) => a.id === 'order-tracking')).toBe(false)
})
