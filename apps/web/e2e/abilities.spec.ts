import type { Ability, Playbook, TestChat } from '@omni/shared'
import { expect, test } from '@playwright/test'

/**
 * The Agents page as Manifest's agent grid: the shop assistant first, then its abilities (Library agents and skills,
 * and the owner's own) with a switch each, then the team's agents. A skill switched on is added and on at once (no
 * AI); an agent switched on runs its tests first (mocked here: it calls the AI) and stays off, saying why, when they
 * fail; one needing setup can't be switched on. Opening one shows its example chat and what it uses.
 */
test('abilities switch on and off, an agent stays off when its tests fail, and one needing setup says so', async ({
  page,
}) => {
  // The skill and the tests it brought (they'd stay behind without it and fill the shop's test cap).
  const remove = async () => {
    const skills = (await page.request.get('/api/playbooks').then((r) => r.json())) as Playbook[]
    const tests = (await page.request.get('/api/learning/tests').then((r) => r.json())) as TestChat[]
    for (const s of skills.filter((s) => s.name === 'Routine builder')) {
      for (const t of tests.filter((t) => t.playbookId === s.id))
        await page.request.delete(`/api/learning/tests/${t.id}`)
      await page.request.delete(`/api/playbooks/${s.id}`)
    }
  }
  await remove()
  await page.setViewportSize({ width: 1440, height: 900 })
  try {
    await page.goto('/agents')
    await expect(page.getByRole('link', { name: /Shop assistant/ })).toBeVisible()
    const grid = page.getByRole('region', { name: 'Abilities' })
    await expect(grid.getByText('More abilities')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Works for you' })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('agents-page.png') })
    // The old Library link lands here.
    await page.goto('/agents?tab=library')
    await expect(page.getByRole('region', { name: 'Abilities' })).toBeVisible()

    // A skill: switched on, it's added and on straight away; off again, it stays in the shop, off.
    const routine = grid.getByRole('listitem').filter({ hasText: 'Routine builder' })
    await routine.getByRole('switch', { name: 'Routine builder on' }).click()
    await expect(routine.getByRole('switch', { name: 'Routine builder on' })).toBeChecked()
    await expect(routine).toContainText('chats this week')
    const added = ((await page.request.get('/api/abilities').then((r) => r.json())) as Ability[]).find(
      (a) => a.name === 'Routine builder',
    )
    expect(added).toMatchObject({ on: true, kind: 'skill' })
    await routine.getByRole('switch', { name: 'Routine builder on' }).click()
    await expect(routine.getByRole('switch', { name: 'Routine builder on' })).not.toBeChecked()

    // One needing setup can't be switched on, and says what it needs.
    const stores = grid.getByRole('listitem').filter({ hasText: 'Store finder' })
    await expect(stores.getByRole('switch')).toBeDisabled()
    await expect(stores).toContainText('Needs a page with your shops’ addresses')

    // An agent: its tests run first; when they fail it stays off and says why (the run is mocked).
    await page.route('**/api/abilities/library%3Areturns', (route) =>
      route.fulfill({ json: { on: false, ref: 'returns', error: 'Only 1 of 3 tests pass. Open it to fix them.' } }),
    )
    const returns = grid
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: 'Returns', exact: true }) })
    await returns.getByRole('switch', { name: 'Returns on' }).click()
    await expect(returns).toContainText('Only 1 of 3 tests pass. Open it to fix them.')
    await expect(returns.getByRole('switch', { name: 'Returns on' })).not.toBeChecked()
    await page.screenshot({ path: test.info().outputPath('abilities.png') })

    // Opening one: its example chat with what it did, and what it uses.
    await returns.getByRole('button', { name: 'Returns', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Returns' })
    await expect(sheet.getByRole('region', { name: 'What it uses' })).toContainText('Changes things')
    await expect(sheet.getByRole('region', { name: 'What it does' })).toBeVisible()
    // The sheet slides in; the picture waits for it to settle.
    await expect
      .poll(() => sheet.evaluate((d) => Math.round(d.getBoundingClientRect().right)))
      .toBe(page.viewportSize()?.width)
    await page.screenshot({ path: test.info().outputPath('ability-sheet.png') })
  } finally {
    await remove()
  }
})
